import Foundation

/// Access under WindowHost's lock. Only one tick runs at a time.
struct WindowPolling {
    private var successes = 0
    private var sleeper: Task<Void, Never>?

    mutating func wake() {
        successes = 0
        sleeper?.cancel()
        sleeper = nil
    }

    mutating func delay(healthy: Bool) -> Duration {
        successes = healthy ? min(3, successes + 1) : 0
        return .seconds(successes == 3 ? 5 : 2)
    }

    mutating func pause(healthy: Bool) -> Task<Void, Never> {
        let interval = delay(healthy: healthy)
        let task = Task<Void, Never> { try? await Task.sleep(for: interval) }
        sleeper = task
        return task
    }
}
