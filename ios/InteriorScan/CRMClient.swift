import Foundation

/// Talks to the CRM's scanner endpoints with the company's scanner key.
struct CRMClient {
    var baseURL: String
    var key: String

    static var current: CRMClient {
        CRMClient(baseURL: UserDefaults.standard.string(forKey: "crmBaseURL") ?? "", key: Keychain.scannerKey)
    }

    enum CRMError: LocalizedError {
        case notSetUp, badAddress, message(String), offline
        var errorDescription: String? {
            switch self {
            case .notSetUp: return "Tap the gear and add the CRM address and scanner key."
            case .badAddress: return "The CRM address in Settings isn't right. It looks like https://yourapp.vercel.app"
            case .message(let text): return text
            case .offline: return "No connection. Your scans are saved on this phone. Send them when you have signal."
            }
        }
    }

    private func url(_ path: String, query: [URLQueryItem] = []) throws -> URL {
        guard !baseURL.isEmpty, !key.isEmpty else { throw CRMError.notSetUp }
        var base = baseURL.trimmingCharacters(in: .whitespacesAndNewlines)
        if !base.lowercased().hasPrefix("http") { base = "https://" + base }
        while base.hasSuffix("/") { base.removeLast() }
        guard var parts = URLComponents(string: base + path), parts.host != nil else { throw CRMError.badAddress }
        if !query.isEmpty { parts.queryItems = query }
        guard let url = parts.url else { throw CRMError.badAddress }
        return url
    }

    private func send<T: Decodable>(_ request: URLRequest, as type: T.Type) async throws -> T {
        var request = request
        request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 30
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: request)
        } catch let error as URLError where [.notConnectedToInternet, .networkConnectionLost, .timedOut].contains(error.code) {
            throw CRMError.offline
        }
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        if !(200..<300).contains(code) {
            if let err = try? JSONDecoder().decode(ErrorResponse.self, from: data) { throw CRMError.message(err.error) }
            throw CRMError.message("The CRM answered with an error (\(code)). Try again.")
        }
        return try JSONDecoder().decode(type, from: data)
    }

    /// Open Restoration jobs, newest first.
    func jobs(search: String = "") async throws -> [CRMJob] {
        let q = search.trimmingCharacters(in: .whitespaces)
        let request = URLRequest(url: try url("/api/scanner/jobs", query: q.isEmpty ? [] : [URLQueryItem(name: "q", value: q)]))
        return try await send(request, as: JobsResponse.self).jobs
    }

    /// Sends rooms to a job. Sending the same room again updates it; nothing is duplicated.
    func sendRooms(_ rooms: [RoomScan], toJob jobId: String) async throws -> SendResponse {
        var request = URLRequest(url: try url("/api/scanner/jobs/\(jobId)/rooms"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        struct Body: Encodable { var rooms: [RoomScan] }
        request.httpBody = try encoder.encode(Body(rooms: rooms))
        return try await send(request, as: SendResponse.self)
    }
}
