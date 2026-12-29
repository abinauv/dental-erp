# Device integration

DentalERP accepts device readings through `POST /api/devices/data`. An
administrator registers a device in the dashboard; registration returns its
API key once. Store that key in the device or trusted gateway and send it as a
Bearer token:

```http
Authorization: Bearer derp_<device-api-key>
Content-Type: application/json
```

```json
{
  "deviceId": "registered-device-id",
  "eventType": "READING",
  "data": { "spo2": 98, "pulse": 72 }
}
```

The database stores only a SHA-256 hash of each key. To replace a lost or
compromised key, an administrator sends `PUT /api/devices/status` with
`{ "id": "registered-device-id", "rotateApiKey": true }`; the new key is
returned once and the old one stops working. Device status and data-log
endpoints do not expose key hashes.

This is a secured ingestion API, not a hardware driver. The device firmware or
a trusted local gateway must translate the manufacturer's protocol into the
JSON request above. Test the integration with the device vendor's supported
firmware and transport before using it for clinical decisions.
