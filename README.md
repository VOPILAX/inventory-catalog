# Inventory Catalog

A lightweight, monochrome inventory catalog that runs in the browser. Products and compressed photos are stored locally in IndexedDB; no account, server, dependencies, or third-party services are required.

## Run locally

Open `index.html` in a current browser. For camera access and reliable offline caching, serve the folder over localhost:

```sh
python3 -m http.server 8000
```

Then visit <http://localhost:8000>. Camera access requires a secure context: use `localhost` locally or HTTPS when deployed. Allow camera permission in the browser and use a device with a camera. If barcode detection is unavailable in the browser, enter the barcode manually.

## Deploy to GitHub Pages

1. Push the repository to GitHub.
2. In **Settings → Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, then save. GitHub Pages for a private repository requires a GitHub plan that supports private Pages; if yours does not, publish the repository or host the static files on another HTTPS provider.
3. Open the published HTTPS URL. The app shell is cached for offline use after its first successful load.

## Use

- **Add product** scans a barcode with the browser's native `BarcodeDetector` when available, or accepts manual entry. Take a photo or choose one from the device. Images are resized to at most 800 × 800 and saved as JPEG at 0.75 quality.
- **Search** filters immediately by name or barcode. **Photo search** captures or uploads an image and ranks catalog photos by a lightweight color-histogram similarity score.
- Product codes are assigned as `PRD-0001` through `PRD-1000`. The 1,000-product limit and current count are always visible. Duplicate barcodes open the existing record instead of creating a second one.
- **Export** downloads a JSON backup (including photos) or a CSV file (product fields only). Import accepts either format; records with duplicate barcodes are skipped and the capacity limit is enforced.
- Data stays in this browser on this device. Export backups regularly, especially before clearing site data or switching devices.

## Storage and privacy

The app makes no network requests apart from optional GitHub Pages hosting. Camera frames and images are processed on-device. IndexedDB quota varies by browser and device; if storage fills, the app reports the save failure and leaves the existing catalog unchanged.
