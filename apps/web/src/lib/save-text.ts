/**
 * Hands a text over as a file. As an app on the home screen of an iPhone or iPad a download
 * would only be shown, over the whole app; there the share sheet has "In Dateien sichern".
 */
export async function saveText(name: string, text: string): Promise<void> {
  const file = new File([text], name, { type: "text/plain" });
  // Only iOS has this property.
  const homeScreen = (navigator as { standalone?: boolean }).standalone === true;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- missing in some browsers
  if (homeScreen && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
    } catch (error) {
      // Closed without choosing: nothing went wrong.
      if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
    }
    return;
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers read the file only after the click.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}
