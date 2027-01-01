# Device integration

Devices send readings to `POST /api/devices/data`. Each device has its own API
key. An admin gets it on the Devices page: when registering the device, or later
with the key button in the device list. The same dialog shows the device's ID. The
key is shown once; only a SHA-256 hash is stored.

```http
POST /api/devices/data
Authorization: Bearer derp_<device API key>
Content-Type: application/json

{
  "deviceId": "<device id>",
  "eventType": "READING",
  "data": { "spo2": 98, "pulse": 72 }
}
```

- `eventType` is optional: `READING` (the default), `ALERT`, `STATUS_CHANGE` or
  `ERROR`. `ERROR` also marks the device as faulty.
- The answer is `201` when the reading was recorded, `401` when the key is missing
  or wrong, and `404` when the key isn't this device's.
- Creating a new key stops the old one straight away. Do this when a key is lost
  or may have leaked. From a script, signed in as an admin: `PUT
/api/devices/status` with `{ "id": "<device id>", "rotateApiKey": true }`.

This is an endpoint to send readings to, not a hardware driver. The device, or a
gateway next to it, has to turn the manufacturer's protocol into this request.
