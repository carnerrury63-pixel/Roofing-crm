import Foundation
import RoomPlan
import simd

/// Turns a RoomPlan CapturedRoom into imperial measurements for the CRM.
enum MeasurementExtractor {
    static let ftPerMeter = 3.28084

    static func measurements(from room: CapturedRoom) -> RoomMeasurements {
        var m = RoomMeasurements()

        // Walls: gross area and ceiling height
        var gross = 0.0
        var maxHeight = 0.0
        for wall in room.walls {
            let w = Double(wall.dimensions.x) * ftPerMeter
            let h = Double(wall.dimensions.y) * ftPerMeter
            gross += w * h
            maxHeight = max(maxHeight, h)
        }
        m.wallGrossSqFt = round2(gross)
        m.ceilingHeightFt = round2(maxHeight)

        // Doors, windows, open passthroughs
        m.doors = room.doors.map(opening)
        m.windows = room.windows.map(opening)
        m.otherOpenings = room.openings.map(opening)

        // Cabinet / counter run (used for tile backsplash)
        let runCategories: [CapturedRoom.Object.Category] = [.storage, .sink, .dishwasher, .stove]
        let run = room.objects
            .filter { runCategories.contains($0.category) }
            .reduce(0.0) { $0 + Double($1.dimensions.x) }
        m.cabinetRunFt = round2(run * ftPerMeter)

        // Floor: prefer RoomPlan's floor polygon (iOS 17+), fall back to wall outline
        if let floor = room.floors.first, floor.polygonCorners.count >= 3 {
            let pts = floor.polygonCorners.map { SIMD2<Double>(Double($0.x), Double($0.y)) }
            m.floorSqFt = round2(polygonArea(pts) * ftPerMeter * ftPerMeter)
            m.perimeterFt = round2(polygonPerimeter(pts) * ftPerMeter)
        } else {
            let hull = convexHull(wallEndpointsXZ(room.walls))
            m.floorSqFt = round2(polygonArea(hull) * ftPerMeter * ftPerMeter)
            m.perimeterFt = round2(polygonPerimeter(hull) * ftPerMeter)
            m.floorAreaEstimated = true
        }
        return m
    }

    // MARK: helpers

    private static func opening(_ s: CapturedRoom.Surface) -> Opening {
        Opening(widthFt: round2(Double(s.dimensions.x) * ftPerMeter),
                heightFt: round2(Double(s.dimensions.y) * ftPerMeter))
    }

    /// Wall end points projected onto the floor plane (world x/z).
    private static func wallEndpointsXZ(_ walls: [CapturedRoom.Surface]) -> [SIMD2<Double>] {
        walls.flatMap { wall -> [SIMD2<Double>] in
            let t = wall.transform
            let center = SIMD3<Double>(Double(t.columns.3.x), Double(t.columns.3.y), Double(t.columns.3.z))
            let dir = SIMD3<Double>(Double(t.columns.0.x), Double(t.columns.0.y), Double(t.columns.0.z))
            let half = Double(wall.dimensions.x) / 2
            let a = center + dir * half
            let b = center - dir * half
            return [SIMD2(a.x, a.z), SIMD2(b.x, b.z)]
        }
    }

    static func polygonArea(_ p: [SIMD2<Double>]) -> Double {
        guard p.count >= 3 else { return 0 }
        var sum = 0.0
        for i in 0..<p.count {
            let a = p[i], b = p[(i + 1) % p.count]
            sum += a.x * b.y - b.x * a.y
        }
        return abs(sum) / 2
    }

    static func polygonPerimeter(_ p: [SIMD2<Double>]) -> Double {
        guard p.count >= 2 else { return 0 }
        var sum = 0.0
        for i in 0..<p.count { sum += simd_distance(p[i], p[(i + 1) % p.count]) }
        return sum
    }

    /// Monotone-chain convex hull. Overestimates L-shaped rooms, so the result is flagged as estimated.
    static func convexHull(_ points: [SIMD2<Double>]) -> [SIMD2<Double>] {
        let pts = points.sorted { $0.x == $1.x ? $0.y < $1.y : $0.x < $1.x }
        guard pts.count >= 3 else { return pts }
        func cross(_ o: SIMD2<Double>, _ a: SIMD2<Double>, _ b: SIMD2<Double>) -> Double {
            (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
        }
        var lower: [SIMD2<Double>] = []
        for p in pts {
            while lower.count >= 2 && cross(lower[lower.count - 2], lower[lower.count - 1], p) <= 0 { lower.removeLast() }
            lower.append(p)
        }
        var upper: [SIMD2<Double>] = []
        for p in pts.reversed() {
            while upper.count >= 2 && cross(upper[upper.count - 2], upper[upper.count - 1], p) <= 0 { upper.removeLast() }
            upper.append(p)
        }
        return Array(lower.dropLast() + upper.dropLast())
    }

    private static func round2(_ v: Double) -> Double { (v * 100).rounded() / 100 }
}
