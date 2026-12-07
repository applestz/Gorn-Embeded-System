# Firebase Admin credential

Place your local Firebase Service Account key at:

~~~text
config/firebase/serviceAccountKey.json
~~~

Do not commit or share this JSON file. It grants privileged access to the Firebase project and is excluded by the repository's .gitignore.

The Gateway automatically looks for the key at this path. From the repository root, install dependencies once:

~~~sh
npm install
~~~

Then start the Gateway from the JonggornDashboard directory:

~~~sh
cd JonggornDashboard
node server.mjs
~~~

If your key is stored elsewhere, set GOOGLE_APPLICATION_CREDENTIALS to its full path before starting the Gateway.

