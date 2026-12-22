import SwiftUI

/// Name the room, correct any measurement, and pick what gets priced.
struct RoomScopeView: View {
    @Binding var room: RoomScan

    var body: some View {
        Form {
            Section("Room") {
                TextField("Name", text: $room.name)
                Picker("Type", selection: $room.type) {
                    ForEach(RoomType.allCases) { Text($0.label).tag($0) }
                }
            }

            Section {
                number("Floor sq ft", $room.measurements.floorSqFt)
                number("Perimeter ft", $room.measurements.perimeterFt)
                number("Ceiling height ft", $room.measurements.ceilingHeightFt)
                number("Wall area sq ft", $room.measurements.wallGrossSqFt)
                number("Cabinet run ft", $room.measurements.cabinetRunFt)
                LabeledContent("Doors", value: "\(room.measurements.doors.count)")
                LabeledContent("Windows", value: "\(room.measurements.windows.count)")
            } header: {
                Text("Measurements (tap to fix)")
            } footer: {
                if room.measurements.floorAreaEstimated {
                    Text("Floor area was worked out from the walls. Check it for L-shaped or angled rooms.")
                        .foregroundStyle(.orange)
                }
            }

            Section("Paint") {
                Toggle("Walls", isOn: $room.scopes.paintWalls)
                Toggle("Ceiling", isOn: $room.scopes.paintCeiling)
                Toggle("Trim and doors", isOn: $room.scopes.paintTrim)
                Stepper("Coats: \(room.scopes.paintCoats)", value: $room.scopes.paintCoats, in: 1...3)
            }

            Section("Drywall") {
                Picker("Hang and finish", selection: $room.scopes.drywall) {
                    ForEach(DrywallScope.allCases) { Text($0.label).tag($0) }
                }
            }

            Section("Floor and trim") {
                Picker("Flooring", selection: $room.scopes.flooring) {
                    ForEach(FlooringType.allCases) { Text($0.label).tag($0) }
                }
                Toggle("Baseboard", isOn: $room.scopes.baseboard)
            }

            Section("Tile") {
                Toggle("Floor tile", isOn: $room.scopes.tileFloor)
                Toggle("Backsplash", isOn: $room.scopes.tileBacksplash)
                if room.scopes.tileBacksplash {
                    number("Backsplash height ft", $room.scopes.backsplashHeightFt)
                }
                number("Shower wall tile sq ft", $room.scopes.tileShowerWallSqFt)
            }

            Section("Doors") {
                Stepper("Replace doors: \(room.scopes.replaceDoors)",
                        value: $room.scopes.replaceDoors, in: 0...max(20, room.measurements.doors.count))
            }
        }
        .navigationTitle(room.name)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func number(_ label: String, _ value: Binding<Double>) -> some View {
        LabeledContent(label) {
            TextField(label, value: value, format: .number.precision(.fractionLength(0...2)))
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
        }
    }
}

/// CRM address and the company's scanner key (kept in the Keychain).
struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @AppStorage("crmBaseURL") private var crmBaseURL = ""
    @State private var key = Keychain.scannerKey
    @State private var testing = false
    @State private var result: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("https://yourapp.vercel.app", text: $crmBaseURL)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("Scanner key (starts with rsk_)", text: $key)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("Paste key") { key = UIPasteboard.general.string ?? key }
                } header: {
                    Text("CRM connection")
                } footer: {
                    Text("Make the key in the CRM: switch to Restoration, then Scanner app.")
                }
                Section {
                    Button {
                        Task { await test() }
                    } label: {
                        HStack { Text("Test connection"); if testing { Spacer(); ProgressView() } }
                    }
                    if let result { Text(result).font(.callout) }
                }
            }
            .navigationTitle("Settings")
            .toolbar { Button("Done") { Keychain.scannerKey = key; dismiss() } }
        }
    }

    private func test() async {
        Keychain.scannerKey = key
        testing = true
        defer { testing = false }
        do {
            let jobs = try await CRMClient.current.jobs()
            result = "Connected. \(jobs.count) open Restoration job\(jobs.count == 1 ? "" : "s")."
        } catch {
            result = error.localizedDescription
        }
    }
}
