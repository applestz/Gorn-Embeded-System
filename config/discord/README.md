# Discord notifications

Create a webhook in the Discord channel that should receive alerts. Save its HTTPS URL as the only line in this file, relative to the repository root.

~~~text
config/discord/webhook-url.txt
~~~

The Gateway reads this local file at startup. The URL grants permission to post to that channel, so keep it private. The repository's `.gitignore` excludes the file.

You can also set `DISCORD_WEBHOOK_URL` before starting the Gateway. The environment variable takes precedence over the local file. Restart `node server.mjs` after changing either setting.

The Gateway sends alerts after Firebase confirms the associated event write:

- A full bin (bin_full)
- Sensor values moving outside or back inside the configured ranges (sensor_abnormal, sensor_normal)
- The ESP32 connection being lost or restored (connection_lost, connection_restored)

Routine `normal_snapshot` records do not send Discord messages. If alerts are missing, check that Node logs `Discord event notifications are enabled.` and that the event appears in `telemetry/history` in Realtime Database. [Firebase setup](../firebase/README.md) · [Gateway setup](../../JonggornDashboard/README.md)
