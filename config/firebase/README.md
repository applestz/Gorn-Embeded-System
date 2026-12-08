# Firebase Admin credential

In Firebase Console, open **Project settings → Service accounts** and generate a private key for your project. Save the JSON at this path relative to the repository root.

~~~text
config/firebase/serviceAccountKey.json
~~~

Do not commit or share this JSON file. It grants privileged access to the Firebase project and is excluded by the repository's .gitignore.

The Gateway loads this key automatically when `GOOGLE_APPLICATION_CREDENTIALS` is unset. To use a key stored elsewhere, set that variable to its full JSON path before starting the Gateway. From the repository root, install dependencies once.

~~~sh
npm install
~~~

Then start the Gateway from `JonggornDashboard`. If the board is on a hotspot, first set `ESP32_URL` to the address shown in Serial Monitor. [Dashboard setup](../../JonggornDashboard/README.md)

~~~sh
cd JonggornDashboard
node server.mjs
~~~

If you use a different Realtime Database, set `FIREBASE_DATABASE_URL` for the Gateway and update the `firebaseConfig` object used by the browser to point to the same project. The Dashboard's **Firebase Cloud** view uses the browser configuration. [Dashboard Firebase configuration](../../JonggornDashboard/dist/app.js)

To verify the setup, check for a new record under `telemetry/latest` or `telemetry/history` in Realtime Database after the Gateway receives sensor data. If uploads are unavailable, the Gateway can keep data in the local telemetry queue until Firebase is reachable. [Telemetry flow and setup](../../JonggornDashboard/README.md#telemetry-และ-firebase)

