/**
 * OneDrive / Microsoft Graph item-path encoding.
 *
 * Graph addresses drive items by path (`/me/drive/root:/A/B/C:/content`) and
 * requires each path segment to be percent-encoded separately. Passing the
 * whole path through `encodeURIComponent` encodes the `/` separators as `%2F`,
 * which Graph reads as folder/file names instead of path boundaries, so nested
 * folders (Proset/YYYY-MM/...) resolve to 404. Microsoft's "Address resources in
 * a drive" guidance calls this out explicitly: encode segments, never the whole
 * URL in one call.
 */
export function encodeOneDrivePath(remotePath: string): string {
  return remotePath
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}
