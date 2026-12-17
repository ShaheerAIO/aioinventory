# AIO Inventory ↔ MDM handshake

Dec 17, 2026 · @Shaheer

AIO Inventory and the MDM can share a lot of data, because they already use the same two keys: the device serial and the AIO backend restaurant ID. We propose starting read-only: Inventory takes a scoped MDM API key and runs a nightly comparison. Writes back into the MDM come later, once the data lines up.

Inventory tracks every unit from purchase order to customer, plus RMA, loss and stock counts. The MDM knows what each device is doing in the field. Joined up, each system closes gaps the other can't see on its own.

## How the two systems line up

| Link | Inventory | MDM |
| --- | --- | --- |
| Device | Serial number (the primary key of every unit) | `devices.serial_number` (AIO serial, e.g. `AT070AA2600030`), plus `hardware_serial` from the chip |
| Restaurant | `deviceLocationMap` restaurantId (AIO dashboard restaurant ID) | `restaurants.backend_restaurant_id` + `backend_env` (prod or stage) |
| Device type | Product catalog (e.g. AIO Nugget, AIO Kiosk, Sunmi D2s KDS) | `product` / `device_class` (t7, kiosk, dongle, kds, pos, tablet…) |
| Access | Inventory server on AWS (ECS), Cognito sign-in for people | Scoped API keys (`Authorization: Bearer mdk_live_…`), limited by permission, restaurant and device kind |

Neither side needs a new mapping table: both store the restaurant ID from the AIO dashboard (backend.prod.aioapp.com).

Only some inventory products are MDM-managed: AIO Nugget (T7 / TSAI), AIO Kiosk and Mega Kiosk, Sunmi D3 Pro and D2s KDS, Samsung Galaxy Tab A9 and A14, and the HK1 stick used for menu boards. Printers, Ubiquiti network gear, Adyen terminals and mounts stay Inventory-only.

## What Inventory would get from MDM

The first five items are reports Inventory can build from a read-only key. The rest add detail to screens that already exist.

| # | What | Why it helps | MDM source | Key permission |
| --- | --- | --- | --- | --- |
| 1 | Proof a device is live | Confirms a unit marked "deployed" is actually running | `GET /api/v1/devices`: `last_seen_at`, online | `devices.read` |
| 2 | Restaurant mismatch | Device checks in at a venue other than the customer Inventory shipped it to: one record is wrong | Device `restaurant_id` → venue `backend_restaurant_id` | `devices.read`, `restaurants.read` |
| 3 | Devices Inventory doesn't know | Serial checks in but has no inventory record: missed Stock In, typo, or an unreplaced `NS-` placeholder | `GET /api/v1/devices` | `devices.read` |
| 4 | "In stock" devices that are checking in | Left the warehouse without a Stock Out | `GET /api/v1/devices` | `devices.read` |
| 5 | Deployed units gone silent | Long-offline units at a customer: RMA, return or churn follow-up | `last_seen_at` | `devices.read` |
| 6 | Device health for RMA decisions | Battery, discharge totals, temperature, crashes and build in Serial Lookup or when servicing a unit | `GET /api/v1/devices/{serial}` | `devices.history`, `devices.crashes` |
| 7 | Production batches | In-house T7 and kiosk serial ranges: pre-fill Stock In, check received serials against the batch | `GET /api/v1/productions` | `productions.read` |
| 8 | Chip-serial check | Flags units whose AIO serial looks rewritten or copied | `GET /api/v1/hardware-serials` | `fleet.serials` |
| 9 | "To place" queue | Enrolled devices not at a venue yet; should match Inventory's staged / pending deployments | Device with no venue | `devices.read` |

## What Inventory can give MDM

| # | What | Why it helps MDM | How |
| --- | --- | --- | --- |
| 1 | Place the device at its venue on Stock Out | Devices stop sitting in "To place"; no one places them by hand | Inventory calls `POST /api/v1/restaurants/{id}/devices` when a deployment is confirmed |
| 2 | Customer for each serial | Device page shows customer name, HubSpot company and deploy date | Endpoint on the Inventory server, or a nightly push |
| 3 | Purchase and supplier details | PO number, supplier, receive date, cost and warranty, for support conversations | Same as above |
| 4 | Lifecycle status | RMA, total loss and returned units stop raising offline alerts and can be retired | Status change pushed, or read nightly |
| 5 | Transfers | Advance notice that a unit is moving venue or warehouse | Event on dispatch and receive |
| 6 | Expected arrivals | Kiosk and T7 POs and shipments in transit, so enrollment profiles are ready before the hardware lands | Read endpoint on the Inventory server |
| 7 | Device kind per serial | MDM's catalog knows T7 and Kiosk 22 only and guesses the rest from the reported model | Inventory's product for each serial |

## Inventory's read-only API (test version)

Base URL: `https://inventory.internal.dev.aioapp.com/mdm/v1`. Every request needs `Authorization: Bearer <key>`; the key is shared out of band. All endpoints are GET only (anything else returns 405), responses are never cached.

- `GET /serials` returns `{ generatedAt, count, serials }`. Optional exact-match filters: `status` (`in-stock`, `in-transit`, `deployed`, `rma`, `total-loss`), `product`, `customer`, `restaurantId` (number).
- `GET /serials/<serial>` returns one record. The serial is matched case-insensitively. 404 if unknown.
- `GET /incoming` returns `{ generatedAt, shipments, orders }`: shipments in transit from suppliers, and open (pending or partial) purchase orders.

```
curl -H "Authorization: Bearer $MDM_API_KEY" \
  "https://inventory.internal.dev.aioapp.com/mdm/v1/serials?status=deployed&restaurantId=42"
```

| Field | Meaning |
| --- | --- |
| `serial` | Serial number, as stored in Inventory (an AMS1 is its bare number) |
| `product` | Inventory product name |
| `category` | Product category, e.g. POS Terminal, Kiosk |
| `status` | `in-stock`, `in-transit`, `deployed`, `rma` or `total-loss` |
| `location` | Warehouse the unit is in, or is heading to if in transit |
| `customer` | Customer it was sent to, when deployed |
| `hubspotCompanyId` | HubSpot company linked to that customer |
| `restaurantId` | AIO dashboard restaurant linked to that customer |
| `businessId` | AIO dashboard business linked to that customer |
| `deployedAt` | When it was sent to the customer |
| `deployRef` | Reference entered on Stock Out (invoice or ticket) |
| `poNumber` | Purchase order it arrived on |
| `supplier` | Supplier it came from |
| `receivedDate` | When it was received into stock; null while in transit |
| `condition` | Condition recorded on receipt or by testing |
| `used` | Whether it was received as a used unit |
| `cost` | Unit cost in USD as recorded in Inventory; null if unknown |

Notes: serials starting `NS-` are placeholders for unserialised items. A `partial` order's quantities are as ordered and may overlap a shipment already in transit.

## Asks of the MDM team

- [ ] **A read-only API key for Inventory** on mdm.aioapp.com with `devices.read`, `restaurants.read`, `productions.read` and `fleet.serials`. Production Inventory talks only to mdm.aioapp.com; Inventory's stage sandbox would use an `mdk_dev_` key on mdm.dev.
- [ ] **A narrow write permission for placing devices**, e.g. `restaurants.place`. Today `POST /api/v1/restaurants/{id}/devices` needs the full admin key, which can also run shell on every device; Inventory should not hold that.
- [ ] **A device-event webhook** (checked in for the first time, moved venue, unenrolled). MDM's only outbound push today is alerts to Slack/Teams, so without it Inventory has to poll the device list.
- [ ] **An endpoint on our side for MDM to call** (customer, PO and lifecycle by serial), if you'd rather read on demand than receive pushes.

## Open questions

- Is `backend_restaurant_id` set on every production venue yet, or are some still unlinked?
- Do DPC devices (Sunmi, Samsung, HK1) report the same serial that is printed on the box, which Inventory records at Stock In?
- While devices are still moving from mdm.dev to prod, which server is the source of truth for each one?

## Proposed first step

1. MDM team issues the read-only key above, limited to the device kinds Inventory sells.
2. Inventory's AWS server stores it as a secret and runs a nightly job against `GET /api/v1/devices` and `/restaurants`.
3. The job produces a report covering items 1–5 of "What Inventory would get from MDM": live, wrong venue, unknown serial, out without a Stock Out, gone silent.
4. Both teams review the first few reports and fix the records on whichever side is wrong.
5. Once the mismatches are low, agree on the write path: placing devices on Stock Out and pushing lifecycle status.
