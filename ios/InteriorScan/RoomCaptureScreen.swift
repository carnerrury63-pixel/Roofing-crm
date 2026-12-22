import SwiftUI
import RoomPlan

/// Full-screen LiDAR capture. Tap Done to finish; RoomPlan processes the scan and hands back a CapturedRoom.
struct RoomCaptureScreen: View {
    let onFinished: (CapturedRoom) -> Void
    let onCancel: () -> Void

    @StateObject private var controller = CaptureController()

    var body: some View {
        ZStack(alignment: .top) {
            RoomCaptureRepresentable(controller: controller)
                .ignoresSafeArea()

            HStack {
                Button("Cancel") {
                    controller.stop()
                    onCancel()
                }
                Spacer()
                if controller.isProcessing {
                    ProgressView().tint(.white)
                } else {
                    Button("Done") { controller.stop() }
                        .bold()
                }
            }
            .padding()
            .background(.ultraThinMaterial)
        }
        .onReceive(controller.$result.compactMap { $0 }) { room in
            onFinished(room)
        }
        .alert("Scan problem", isPresented: Binding(
            get: { controller.errorMessage != nil },
            set: { if !$0 { controller.errorMessage = nil } })
        ) {
            Button("OK") { onCancel() }
        } message: {
            Text(controller.errorMessage ?? "")
        }
    }
}

@MainActor
final class CaptureController: ObservableObject {
    @Published var result: CapturedRoom?
    @Published var isProcessing = false
    @Published var errorMessage: String?
    weak var view: RoomCaptureView?

    func stop() {
        isProcessing = true
        view?.captureSession.stop()
    }
}

struct RoomCaptureRepresentable: UIViewRepresentable {
    @ObservedObject var controller: CaptureController

    func makeCoordinator() -> Coordinator { Coordinator(controller: controller) }

    func makeUIView(context: Context) -> RoomCaptureView {
        let view = RoomCaptureView(frame: .zero)
        view.delegate = context.coordinator
        controller.view = view
        view.captureSession.run(configuration: RoomCaptureSession.Configuration())
        return view
    }

    func updateUIView(_ uiView: RoomCaptureView, context: Context) {}

    final class Coordinator: NSObject, RoomCaptureViewDelegate {
        let controller: CaptureController

        init(controller: CaptureController) {
            self.controller = controller
            super.init()
        }

        // RoomCaptureViewDelegate inherits NSCoding; these satisfy the requirement.
        required init?(coder: NSCoder) { fatalError("not used") }
        func encode(with coder: NSCoder) {}

        func captureView(shouldPresent roomDataForProcessing: CapturedRoomData, error: Error?) -> Bool {
            true
        }

        func captureView(didPresent processedResult: CapturedRoom, error: Error?) {
            Task { @MainActor in
                controller.isProcessing = false
                if let error {
                    controller.errorMessage = error.localizedDescription
                } else {
                    controller.result = processedResult
                }
            }
        }
    }
}
