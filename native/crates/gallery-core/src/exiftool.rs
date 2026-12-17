//! Persistent exiftool process (`-stay_open True -@ -`), the protocol `exiftool-vendored` uses.
//! One request at a time; each request ends with `-execute<N>` and its output with `{ready<N>}`.

use anyhow::{anyhow, Context, Result};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::Mutex;

struct Proc {
    _child: Child,
    stdin: ChildStdin,
    stdout: ChildStdout,
}

pub struct ExifTool {
    exe: PathBuf,
    proc: Mutex<Option<Proc>>,
    seq: AtomicU64,
}

impl ExifTool {
    pub fn new(exe: PathBuf) -> Self {
        Self { exe, proc: Mutex::new(None), seq: AtomicU64::new(1) }
    }

    pub fn exe(&self) -> &PathBuf {
        &self.exe
    }

    fn spawn(&self) -> Result<Proc> {
        let mut cmd = Command::new(&self.exe);
        cmd.args(["-stay_open", "True", "-@", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = cmd.spawn().with_context(|| format!("spawn {}", self.exe.display()))?;
        let stdin = child.stdin.take().ok_or_else(|| anyhow!("no stdin"))?;
        let stdout = child.stdout.take().ok_or_else(|| anyhow!("no stdout"))?;
        Ok(Proc { _child: child, stdin, stdout })
    }

    /// Runs one exiftool command and returns its raw stdout (binary-safe).
    pub async fn execute(&self, args: &[&str]) -> Result<Vec<u8>> {
        let mut guard = self.proc.lock().await;
        if guard.is_none() {
            *guard = Some(self.spawn()?);
        }
        let n = self.seq.fetch_add(1, Ordering::Relaxed);
        let result = run(guard.as_mut().unwrap(), n, args).await;
        if result.is_err() {
            *guard = None; // restart on next call
        }
        result
    }

    pub async fn read_orientation(&self, file: &str) -> Result<Option<u8>> {
        let out = self.execute(&["-charset", "filename=utf8", "-n", "-s3", "-Orientation", file]).await?;
        Ok(String::from_utf8_lossy(&out).trim().parse::<u8>().ok().filter(|o| (1..=8).contains(o)))
    }

    pub async fn extract_jpg_from_raw(&self, file: &str) -> Result<Vec<u8>> {
        let out = self.execute(&["-charset", "filename=utf8", "-b", "-JpgFromRaw", file]).await?;
        if out.len() < 4 || out[0] != 0xFF || out[1] != 0xD8 {
            return Err(anyhow!("no embedded JpgFromRaw in {file}"));
        }
        Ok(out)
    }

    pub async fn set_orientation(&self, file: &str, orientation: u8) -> Result<()> {
        let tag = format!("-Orientation={orientation}");
        self.execute(&["-charset", "filename=utf8", "-n", &tag, "-overwrite_original", file]).await?;
        Ok(())
    }
}

async fn run(p: &mut Proc, n: u64, args: &[&str]) -> Result<Vec<u8>> {
    let mut req = String::new();
    for a in args {
        if a.contains('\n') {
            return Err(anyhow!("argument contains a newline"));
        }
        req.push_str(a);
        req.push('\n');
    }
    req.push_str(&format!("-execute{n}\n"));
    p.stdin.write_all(req.as_bytes()).await?;
    p.stdin.flush().await?;

    let marker = format!("{{ready{n}}}").into_bytes();
    let mut buf = Vec::with_capacity(64 * 1024);
    let mut chunk = vec![0u8; 64 * 1024];
    loop {
        let read = tokio::time::timeout(std::time::Duration::from_secs(30), p.stdout.read(&mut chunk))
            .await
            .map_err(|_| anyhow!("exiftool timed out"))??;
        if read == 0 {
            return Err(anyhow!("exiftool exited"));
        }
        buf.extend_from_slice(&chunk[..read]);
        let tail_start = buf.len().saturating_sub(marker.len() + 4);
        if let Some(pos) = find(&buf[tail_start..], &marker) {
            buf.truncate(tail_start + pos);
            return Ok(buf);
        }
    }
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}
