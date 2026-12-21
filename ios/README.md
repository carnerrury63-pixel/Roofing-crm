# Room scanner (iPhone)

The Restoration division's LiDAR room scanner. It measures each room with Apple's RoomPlan
(walls, floor, ceiling, doors, windows, cabinets), lets you fix any number and pick the work,
and sends the rooms to a Restoration job in the CRM. The job page then shows the rooms and the
estimate for paint, drywall, flooring, trim, tile and doors.

Needs an iPhone 12 Pro or newer **Pro** model (or an iPad Pro with LiDAR), iOS 17 or later.

## Put it on your phone (Mac with Xcode)

1. Xcode → File → New → Project → iOS **App**. Name `InteriorScan`, interface **SwiftUI**, minimum iOS **17.0**.
2. Delete the generated `ContentView.swift` and `InteriorScanApp.swift`, then drag in every `.swift` file from `ios/InteriorScan/`.
3. Target → Info → add **Privacy - Camera Usage Description**: `Measures rooms for your estimate.`
4. Target → Signing & Capabilities → pick your team.
5. Plug in the iPhone, pick it at the top, press Run.

A free Apple account puts it on your own phone for 7 days at a time. The $99/year Apple
Developer account is needed to give it to other phones through TestFlight.

## Connect it to the CRM

1. In the CRM, switch to **Restoration** → **Scanner app** → make a key → **Copy key**.
2. In the scanner app, tap the gear. Enter the CRM address and paste the key. Tap **Test connection**.

Lost a phone? Turn its key off on the same CRM page. The app stops working right away.

## Using it

Tap **+** and pick the job → **Scan a room** → walk the room slowly, pointing at the walls, the
floor edge, doors, windows and cabinets → **Done** → name the room, fix any number, pick the
work → **Save** → repeat → **Send to the CRM**.

Scans are saved on the phone first, so nothing is lost without signal. Sending a room again
updates it in the CRM instead of making a copy.

## Accuracy

- Walls, doors and windows come straight from RoomPlan and are usually within a couple of inches.
- Floor area uses RoomPlan's floor outline. If that's missing, the app works it out from the walls
  and marks it "estimated", because L-shaped rooms come out too big that way. Check those.
- Shower wall tile is typed in by hand.
