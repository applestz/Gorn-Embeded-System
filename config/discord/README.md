# Discord notifications

Create a webhook in the Discord channel that should receive alerts, then save the webhook URL as the only line in:

~~~text
config/discord/webhook-url.txt
~~~

The Gateway reads this local file automatically. Keep it private: the URL grants permission to post messages to that channel. The file is excluded by the repository's .gitignore; share it with the computer running the Gateway through a private channel and do not commit it.

You can also set `DISCORD_WEBHOOK_URL` before starting the Gateway. The environment variable takes precedence over the local file.

The Gateway sends alerts after Firebase confirms the associated event write:

- A full bin (bin_full)
- Sensor values moving outside or back inside the configured ranges (sensor_abnormal, sensor_normal)
- The ESP32 connection being lost or restored (connection_lost, connection_restored)

Routine normal_snapshot records do not send Discord messages.
