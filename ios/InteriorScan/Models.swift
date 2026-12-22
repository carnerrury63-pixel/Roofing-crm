import Foundation

// Shapes match packages/interior/src/types.ts in the CRM. Field names are sent as-is.

enum RoomType: String, Codable, CaseIterable, Identifiable {
    case bedroom, living, kitchen, bathroom, hallway, other
    var id: String { rawValue }
    var label: String {
        switch self {
        case .living: return "Living room"
        default: return rawValue.capitalized
        }
    }
}

enum DrywallScope: String, Codable, CaseIterable, Identifiable {
    case none, walls, wallsAndCeiling
    var id: String { rawValue }
    var label: String {
        switch self {
        case .none: return "None"
        case .walls: return "Walls"
        case .wallsAndCeiling: return "Walls + ceiling"
        }
    }
}

enum FlooringType: String, Codable, CaseIterable, Identifiable {
    case none, lvp, laminate, carpet, hardwood
    var id: String { rawValue }
    var label: String {
        switch self {
        case .none: return "None"
        case .lvp: return "LVP"
        default: return rawValue.capitalized
        }
    }
}

/// The work to price in a room.
struct Scopes: Codable, Equatable {
    var paintWalls = false
    var paintCeiling = false
    var paintTrim = false
    var paintCoats = 2
    var drywall: DrywallScope = .none
    var flooring: FlooringType = .none
    var baseboard = false
    var tileFloor = false
    var tileBacksplash = false
    var backsplashHeightFt: Double = 1.5
    var tileShowerWallSqFt: Double = 0
    var replaceDoors = 0
}

struct Opening: Codable, Equatable {
    var widthFt: Double
    var heightFt: Double
}

/// Measured by the scan. Every number can be corrected by hand before sending.
struct RoomMeasurements: Codable, Equatable {
    var floorSqFt: Double = 0
    var perimeterFt: Double = 0
    var ceilingHeightFt: Double = 0
    var wallGrossSqFt: Double = 0
    var doors: [Opening] = []
    var windows: [Opening] = []
    var otherOpenings: [Opening] = []
    var cabinetRunFt: Double = 0
    var floorAreaEstimated = false
}

struct RoomScan: Codable, Identifiable, Equatable {
    /// Stays the same for the room forever, so sending it again updates it in the CRM.
    var id = UUID()
    var name: String
    var type: RoomType
    var measurements: RoomMeasurements
    var scopes = Scopes()
    var scannedAt = Date()
    /// Changed since it was last sent to the CRM.
    var needsSending = true
}

/// A Restoration job picked from the CRM, with the rooms scanned for it on this phone.
struct Job: Codable, Identifiable, Equatable {
    var id: String // the CRM's job id
    var customerName: String
    var address: String
    var jobNumber: Int?
    var rooms: [RoomScan] = []
    var lastTotal: Double?
    var lastSentAt: Date?

    var unsentCount: Int { rooms.filter(\.needsSending).count }
}

// MARK: - CRM responses

struct CRMJob: Codable, Identifiable {
    var id: String
    var customerName: String
    var street: String
    var city: String
    var jobNumber: Int?
    var stage: String
    var roomCount: Int
}

struct JobsResponse: Codable { var jobs: [CRMJob] }

struct SendResponse: Codable {
    var roomCount: Int
    var total: Double
    var warnings: [String]
}

struct ErrorResponse: Codable { var error: String }
