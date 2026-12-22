import SwiftUI

/// Open Restoration jobs from the CRM. Search by name, street or job number.
struct JobPickerView: View {
    let onPick: (CRMJob) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    @State private var jobs: [CRMJob] = []
    @State private var loading = false
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            List {
                if let problem {
                    Section { Text(problem).foregroundStyle(.red) }
                }
                ForEach(jobs) { job in
                    Button {
                        onPick(job)
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            HStack {
                                Text(job.customerName).font(.headline)
                                if let n = job.jobNumber { Text("#\(n)").foregroundStyle(.secondary) }
                            }
                            Text("\(job.street), \(job.city)").font(.caption).foregroundStyle(.secondary)
                            if job.roomCount > 0 {
                                Text("\(job.roomCount) room\(job.roomCount == 1 ? "" : "s") already in the CRM")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    .foregroundStyle(.primary)
                }
                if !loading && jobs.isEmpty && problem == nil {
                    Text(search.isEmpty ? "No open Restoration jobs. Add the lead in the CRM first." : "No jobs match.")
                        .foregroundStyle(.secondary)
                }
            }
            .overlay { if loading && jobs.isEmpty { ProgressView() } }
            .searchable(text: $search, prompt: "Name, street or job #")
            .navigationTitle("Pick a job")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .refreshable { await load() }
            .task(id: search) {
                // Small pause so each keystroke doesn't hit the CRM.
                try? await Task.sleep(for: .milliseconds(search.isEmpty ? 0 : 350))
                guard !Task.isCancelled else { return }
                await load()
            }
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            jobs = try await CRMClient.current.jobs(search: search)
            problem = nil
        } catch is CancellationError {
        } catch {
            problem = error.localizedDescription
        }
    }
}
