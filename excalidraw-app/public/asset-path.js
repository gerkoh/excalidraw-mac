// Excalidraw loads its fonts from the app itself. Runs before the app's modules.
window.EXCALIDRAW_ASSET_PATH = new URL(".", window.location.href).href;
