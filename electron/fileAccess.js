const path = require("path");

// Which drawings the page may read and write by path: only ones that reached the app through
// the user (a dialog, Finder, Open Recent, a restored tab) or through an assistant's tools, which main
// checks itself. A path the page makes up is refused, so a script that got into the page can't
// go through the user's other drawings.
const createFileAccess = () => {
  const granted = new Set();
  const usable = (filePath) => typeof filePath === "string" && path.isAbsolute(filePath);
  return {
    grant: (filePath) => {
      if (usable(filePath)) granted.add(path.resolve(filePath));
    },
    isGranted: (filePath) => usable(filePath) && granted.has(path.resolve(filePath)),
  };
};

module.exports = { createFileAccess };
