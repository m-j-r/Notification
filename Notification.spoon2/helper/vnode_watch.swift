import Foundation

func fail(_ message: String, code: Int32) -> Never {
    fputs(message + "\n", stderr)
    exit(code)
}

guard CommandLine.arguments.count == 2 else { fail("usage: vnode_watch FILE", code: 2) }
let path = CommandLine.arguments[1]

let descriptor = open(path, O_EVTONLY)
guard descriptor >= 0 else { fail("cannot open \(path): \(String(cString: strerror(errno)))", code: 1) }

let fileSource = DispatchSource.makeFileSystemObjectSource(
    fileDescriptor: descriptor, eventMask: [.write, .extend, .delete, .rename], queue: .main)
fileSource.setEventHandler {
    let events = fileSource.data
    if events.contains(.delete) || events.contains(.rename) {
        print("replaced")
        fflush(stdout)
        exit(3)
    }
    print("change")
    fflush(stdout)
}
fileSource.resume()

let inputSource = DispatchSource.makeReadSource(fileDescriptor: STDIN_FILENO, queue: .main)
inputSource.setEventHandler {
    var buffer = [UInt8](repeating: 0, count: 256)
    let count = read(STDIN_FILENO, &buffer, buffer.count)
    if count == 0 || (count < 0 && errno != EINTR) { exit(0) }
}
inputSource.resume()

print("watching")
fflush(stdout)
dispatchMain()
