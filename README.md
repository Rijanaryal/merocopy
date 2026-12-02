# StudyNest

StudyNest is a static app made with HTML, CSS, and vanilla JavaScript. No build step, framework, package manager, server API, or hosted database is required.

## Run it

Open `index.html` in a modern browser and enter the access code `0489`. Notes are saved in that browser's IndexedDB and stay on that browser/device. They are not synced between devices.

The code is a convenience screen lock only: it is visible in the JavaScript source and does not encrypt the notes. Do not rely on it to protect sensitive information.

Use **Export** in the sidebar to download a JSON backup. **Import** adds notes from a StudyNest JSON backup without replacing existing notes. Notes saved by the earlier browser-only version are imported automatically when possible.

## Files

- `index.html` - page structure
- `app/globals.css` and `app/reader.css` - styles
- `app.js` - interface behavior and IndexedDB storage
