// Yes/no questions. In a browser window.confirm blocks and returns a boolean, but in the desktop app Tauri's
// dialog plugin replaces it with an async one. Its promise is always truthy, so `if (!confirm(...))` never
// stops anything there. Always go through ask() and await it.

let open = false;

/** True only when the user says yes. A second question while one is open counts as a no. */
export async function ask(message: string): Promise<boolean> {
  if (open) return false;
  open = true;
  try {
    return (await (window.confirm(message) as boolean | Promise<boolean>)) === true;
  } catch {
    return false; // the popup couldn't open: never treat that as a yes
  } finally {
    open = false;
  }
}
