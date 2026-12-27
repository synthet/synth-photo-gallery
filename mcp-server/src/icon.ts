/** The icon of this server. It is in the source code, because a copy of the server can miss a separate file. */

/** A PNG of 32 x 32 pixels from the Synth icon family, as base64. */
const PNG =
    "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAABXElEQVR42u2WsUoDQRRFz5u4bjeJwTSSJiiIIMH/iF0+wG8wINhY2QiCra0fYE" +
    "p/JKIQCQQ0jaJkUgiJBsZCEjebDZjN7qq4r5t5j7l37szcefDfQ/wTWuu8iFMDqYpQAtwFMQbW0haxl9YOz3q9XncmgVyusAP2CliLacMdEVXp" +
    "dp8aUwS01nmllq9jBB+TsPa9PFJCjZmIU0sAHKAo4uyPBspzGtUE794Ya+lLAUr+qsPjU0obm4ErtFtNTo4O5qrzxHqAAtO3fdai/tx364Kw1E" +
    "/7QEogJRAJgXarGSo34QOLRMA7/ztHEIkCIZwwWgVCOGH6DFMCv5PAIKzDzeuE1tKfakqz2dVbEbYS2viNMc/bvqbU1hNUvh6gQHZFxGkAxZjB" +
    "H2BYNsaYCQU++3S1C3TiBBfJVEbgABlvtt9/fXRd50Ik8wYUAB3BfzEA7oBzGO4Z83JPGp74ALl9byOTV6AxAAAAAElFTkSuQmCC";

/** For serverInfo. Embedded, so a client needs no download. It names no sizes: some versions of Cursor refused a server that did. */
export const SERVER_ICONS = [{ src: `data:image/png;base64,${PNG}`, mimeType: "image/png" }];
