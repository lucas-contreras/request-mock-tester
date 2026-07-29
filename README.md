# Request Mock Tester (Chrome Extension)

A minimal Chrome extension for mocking frontend HTTP requests without heavy setup.

## What it does

- Intercepts `fetch` and `XMLHttpRequest` in pages.
- Lets you define simple mock rules from the popup.
- Supports:
  - URL contains match
  - HTTP method match (`Any`, `GET`, `POST`, etc.)
  - Mock status code
  - Mock response body
  - Mock response headers
  - Optional response delay
- Global enable/disable switch.

## Load in Chrome

1. Open `chrome://extensions/`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this folder: `c:\dev\chrome-extension`.

## Use it

1. Open your target web app in a tab.
2. Open the extension popup.
3. Add a rule, for example:
   - Method: `GET`
   - URL contains: `/api/users`
   - Status: `500`
   - Body: `{"error":"Mocked error"}`
4. Refresh the web page.
5. Requests matching the rule are mocked.

## Notes

- Matching is "URL contains" (simple and fast).
- The extension runs only in your browser and is intended for local/dev testing.
- If a request does not match any rule, it goes to the real backend.
