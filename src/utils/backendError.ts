/**
 * HTTP status and message of a failed backend call. Errors arrive as text, because they cross IPC:
 * "API PATCH /api/x returned HTTP 409: {...}" in Electron, "PATCH /backend/x failed (409): {...}" in the browser.
 */
export function parseBackendError(error: unknown): { status: number | null; message: string } {
    const text = error instanceof Error ? error.message : String(error);
    const match = /(?:returned HTTP (\d{3})|failed \((\d{3})\))(?:: ([\s\S]*))?$/.exec(text);
    if (!match) return { status: null, message: text };
    const status = Number(match[1] ?? match[2]);
    const body = match[3] ?? '';
    try {
        const { detail, error: reason } = JSON.parse(body) as { detail?: unknown; error?: unknown };
        if (typeof detail === 'string') return { status, message: detail };
        if (typeof reason === 'string') return { status, message: reason };
        if (detail !== undefined) return { status, message: JSON.stringify(detail) };
    } catch {
        // Not JSON: show the text.
    }
    return { status, message: body || text };
}
