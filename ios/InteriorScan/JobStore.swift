import Foundation

/// Every scan is saved on the phone first, so nothing is lost without signal or if the app closes.
@MainActor
final class JobStore: ObservableObject {
    @Published private(set) var jobs: [Job] = []

    private let fileURL: URL = FileManager.default
        .urls(for: .documentDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("jobs.json")

    init() { load() }

    func job(_ id: Job.ID) -> Job? { jobs.first { $0.id == id } }

    /// Opens a CRM job on this phone (or returns it if it's already here).
    func open(_ crm: CRMJob) -> Job.ID {
        if let i = jobs.firstIndex(where: { $0.id == crm.id }) {
            jobs[i].customerName = crm.customerName
            jobs[i].address = "\(crm.street), \(crm.city)"
            jobs[i].jobNumber = crm.jobNumber
        } else {
            jobs.insert(Job(id: crm.id, customerName: crm.customerName, address: "\(crm.street), \(crm.city)", jobNumber: crm.jobNumber), at: 0)
        }
        save()
        return crm.id
    }

    func update(_ job: Job) {
        guard let i = jobs.firstIndex(where: { $0.id == job.id }) else { return }
        jobs[i] = job
        save()
    }

    func remove(at offsets: IndexSet) {
        jobs.remove(atOffsets: offsets)
        save()
    }

    private func load() {
        guard let data = try? Data(contentsOf: fileURL) else { return }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        jobs = (try? decoder.decode([Job].self, from: data)) ?? []
    }

    private func save() {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        if let data = try? encoder.encode(jobs) {
            try? data.write(to: fileURL, options: [.atomic, .completeFileProtection])
        }
    }
}
