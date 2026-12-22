import SwiftUI
import RoomPlan

/// One job: scan rooms, fix numbers, pick the work, send to the CRM.
struct JobView: View {
    let jobID: Job.ID
    @EnvironmentObject var store: JobStore

    @State private var scanning = false
    @State private var justScanned: RoomScan?
    @State private var newRoom: RoomScan?
    @State private var sending = false
    @State private var message: String?

    private var job: Job? { store.job(jobID) }

    var body: some View {
        Group {
            if let job {
                Form {
                    Section {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(job.customerName).font(.headline)
                            Text(job.address).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }

                    Section("Rooms") {
                        ForEach(job.rooms) { room in
                            NavigationLink {
                                RoomEditor(jobID: jobID, roomID: room.id)
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack {
                                        Text(room.name).font(.headline)
                                        if room.needsSending {
                                            Image(systemName: "arrow.up.circle").foregroundStyle(.orange)
                                                .accessibilityLabel("Not sent yet")
                                        }
                                    }
                                    Text(String(format: "%.0f sq ft floor · %.0f sq ft walls · %@",
                                                room.measurements.floorSqFt, room.measurements.wallGrossSqFt, room.type.label))
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                        .onDelete { offsets in
                            var j = job
                            j.rooms.remove(atOffsets: offsets)
                            store.update(j)
                        }

                        Button { scanning = true } label: {
                            Label("Scan a room", systemImage: "viewfinder")
                        }
                    }

                    Section {
                        Button {
                            Task { await send() }
                        } label: {
                            HStack {
                                Label(job.unsentCount > 0 ? "Send \(job.unsentCount) room\(job.unsentCount == 1 ? "" : "s") to the CRM" : "Send all rooms again",
                                      systemImage: "paperplane")
                                if sending { Spacer(); ProgressView() }
                            }
                        }
                        .disabled(job.rooms.isEmpty || sending)

                        if let total = job.lastTotal {
                            LabeledContent("Estimate in the CRM", value: total, format: .currency(code: "USD"))
                        }
                        if let sent = job.lastSentAt {
                            LabeledContent("Last sent", value: sent.formatted(date: .abbreviated, time: .shortened))
                        }
                    } footer: {
                        Text("Removing a room here doesn't remove it from the CRM. Remove it on the job page.")
                    }
                }
                .navigationTitle(job.customerName)
                .navigationBarTitleDisplayMode(.inline)
            } else {
                ContentUnavailableView("Job not on this phone", systemImage: "questionmark.folder")
            }
        }
        .fullScreenCover(isPresented: $scanning, onDismiss: {
            // Open the room sheet only after the camera screen is fully gone.
            if let room = justScanned {
                justScanned = nil
                newRoom = room
            }
        }) {
            RoomCaptureScreen(
                onFinished: { captured in
                    justScanned = RoomScan(
                        name: "Room \((job?.rooms.count ?? 0) + 1)",
                        type: .other,
                        measurements: MeasurementExtractor.measurements(from: captured)
                    )
                    scanning = false
                },
                onCancel: { scanning = false }
            )
        }
        .sheet(item: $newRoom) { room in
            NavigationStack {
                NewRoomSheet(room: room) { saved in
                    if var j = job {
                        j.rooms.append(saved)
                        store.update(j)
                    }
                    newRoom = nil
                } onDiscard: {
                    newRoom = nil
                }
            }
        }
        .alert("CRM", isPresented: Binding(get: { message != nil }, set: { if !$0 { message = nil } })) {
            Button("OK") {}
        } message: { Text(message ?? "") }
    }

    private func send() async {
        guard var j = job else { return }
        sending = true
        defer { sending = false }
        // Send everything: rooms already in the CRM just update, so this is always safe.
        do {
            let res = try await CRMClient.current.sendRooms(j.rooms, toJob: j.id)
            for i in j.rooms.indices { j.rooms[i].needsSending = false }
            j.lastTotal = res.total
            j.lastSentAt = Date()
            store.update(j)
            var text = "Sent. The job has \(res.roomCount) room\(res.roomCount == 1 ? "" : "s"). Estimate: \(res.total.formatted(.currency(code: "USD")))"
            if !res.warnings.isEmpty { text += "\n\n" + res.warnings.joined(separator: "\n\n") }
            message = text
        } catch {
            message = error.localizedDescription
        }
    }
}

/// Edits a saved room. Any change marks it to be sent again.
private struct RoomEditor: View {
    let jobID: Job.ID
    let roomID: RoomScan.ID
    @EnvironmentObject var store: JobStore

    var body: some View {
        if let job = store.job(jobID), let index = job.rooms.firstIndex(where: { $0.id == roomID }) {
            RoomScopeView(room: Binding(
                get: { job.rooms[index] },
                set: { newValue in
                    var j = job
                    var r = newValue
                    if r != j.rooms[index] { r.needsSending = true }
                    j.rooms[index] = r
                    store.update(j)
                }
            ))
        }
    }
}

/// Shown right after a scan: name the room, check the numbers, pick the work.
private struct NewRoomSheet: View {
    @State var room: RoomScan
    let onSave: (RoomScan) -> Void
    let onDiscard: () -> Void

    var body: some View {
        RoomScopeView(room: $room)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Discard", role: .destructive, action: onDiscard) }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { onSave(room) } }
            }
    }
}
