import SwiftUI
import RoomPlan

@main
struct InteriorScanApp: App {
    @StateObject private var store = JobStore()

    var body: some Scene {
        WindowGroup {
            if RoomCaptureSession.isSupported {
                JobListView().environmentObject(store)
            } else {
                ContentUnavailableView(
                    "LiDAR needed",
                    systemImage: "camera.metering.unknown",
                    description: Text("Room scanning needs an iPhone 12 Pro or newer Pro model, or an iPad Pro with LiDAR.")
                )
            }
        }
    }
}

/// Jobs opened on this phone. Tap + to pick another Restoration job from the CRM.
struct JobListView: View {
    @EnvironmentObject var store: JobStore
    @State private var showSettings = false
    @State private var showPicker = false
    @State private var path: [Job.ID] = []

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if store.jobs.isEmpty {
                    Section {
                        Text("Tap + to pick a Restoration job from the CRM, then scan its rooms.")
                            .foregroundStyle(.secondary)
                    }
                }
                ForEach(store.jobs) { job in
                    NavigationLink(value: job.id) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(job.customerName).font(.headline)
                            Text(job.address).font(.caption).foregroundStyle(.secondary)
                            HStack(spacing: 8) {
                                Text("\(job.rooms.count) room\(job.rooms.count == 1 ? "" : "s")")
                                if job.unsentCount > 0 {
                                    Label("\(job.unsentCount) not sent", systemImage: "arrow.up.circle")
                                        .foregroundStyle(.orange)
                                }
                            }
                            .font(.caption)
                        }
                    }
                }
                .onDelete { store.remove(at: $0) }
            }
            .navigationTitle("Room scans")
            .navigationDestination(for: Job.ID.self) { id in JobView(jobID: id) }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { showSettings = true } label: { Image(systemName: "gear") }
                        .accessibilityLabel("Settings")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showPicker = true } label: { Image(systemName: "plus") }
                        .accessibilityLabel("Pick a job")
                }
            }
            .sheet(isPresented: $showSettings) { SettingsView() }
            .sheet(isPresented: $showPicker) {
                JobPickerView { crmJob in
                    let id = store.open(crmJob)
                    showPicker = false
                    path = [id]
                }
            }
        }
    }
}
