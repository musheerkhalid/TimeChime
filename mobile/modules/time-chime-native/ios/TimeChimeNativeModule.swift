import ExpoModulesCore
import Foundation

private struct ParsedWav {
  let sampleRate: Int
  let channels: Int
  let samples: [Int16]
}

private enum WavRenderError: Error, LocalizedError {
  case invalidUri(String)
  case invalidWavFormat(String)

  var errorDescription: String? {
    switch self {
    case .invalidUri(let uri):
      return "Unable to load audio asset URI: \(uri)"
    case .invalidWavFormat(let msg):
      return "Unsupported WAV format: \(msg)"
    }
  }
}

public class TimeChimeNativeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TimeChimeNative")

    AsyncFunction("clearIosActiveSounds") { () -> Int in
      let soundsDir = try self.ensureLibrarySoundsDir()
      let items = try FileManager.default.contentsOfDirectory(
        at: soundsDir,
        includingPropertiesForKeys: nil
      )
      var removed = 0
      for url in items where url.lastPathComponent.hasPrefix("tc_active_") && url.pathExtension.lowercased() == "wav" {
        try FileManager.default.removeItem(at: url)
        removed += 1
      }
      return removed
    }

    AsyncFunction("renderIosActiveSound") { (
      voiceAssetUri: String,
      bellAssetUri: String?,
      outputFilename: String,
      volumePercent: Int,
      speechRate: Double,
      bellEnabled: Bool
    ) -> String in
      let soundsDir = try self.ensureLibrarySoundsDir()
      let voiceData = try self.loadData(from: voiceAssetUri)
      let voiceWav = try self.parseWavPcm16(voiceData)

      let clampedVolume = max(0, min(100, volumePercent))
      let clampedRate = max(0.5, min(2.0, speechRate))

      let voiceMono = self.toMono(samples: voiceWav.samples, channels: voiceWav.channels)
      let processedVoice = self.processSamples(
        samples: voiceMono,
        speed: clampedRate,
        volumePercent: clampedVolume
      )

      var finalSamples: [Int16]
      if bellEnabled, let bellUri = bellAssetUri, !bellUri.isEmpty {
        let bellData = try self.loadData(from: bellUri)
        let bellWav = try self.parseWavPcm16(bellData)
        var bellMono = self.toMono(samples: bellWav.samples, channels: bellWav.channels)
        if bellWav.sampleRate != voiceWav.sampleRate {
          bellMono = self.resampleMono(
            samples: bellMono,
            srcRate: bellWav.sampleRate,
            dstRate: voiceWav.sampleRate
          )
        }
        let processedBell = self.processSamples(
          samples: bellMono,
          speed: 1.0,
          volumePercent: clampedVolume
        )
        let silenceFrames = max(0, Int((Double(voiceWav.sampleRate) * 0.25).rounded()))
        finalSamples = []
        finalSamples.reserveCapacity(processedBell.count + silenceFrames + processedVoice.count)
        finalSamples.append(contentsOf: processedBell)
        finalSamples.append(contentsOf: repeatElement(Int16(0), count: silenceFrames))
        finalSamples.append(contentsOf: processedVoice)
      } else {
        finalSamples = processedVoice
      }

      // iOS UNNotificationSound requires audio <= 30 seconds
      let maxFrames = voiceWav.sampleRate * 30
      if finalSamples.count > maxFrames && maxFrames > 0 {
        finalSamples = Array(finalSamples.prefix(maxFrames))
      }

      let wavOut = self.encodeWavPcm16Mono(samples: finalSamples, sampleRate: voiceWav.sampleRate)
      let safeName = URL(fileURLWithPath: outputFilename).lastPathComponent
      let outUrl = soundsDir.appendingPathComponent(safeName)
      try wavOut.write(to: outUrl, options: .atomic)
      return safeName
    }
  }

  private func ensureLibrarySoundsDir() throws -> URL {
    let libraryDir = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first!
    let soundsDir = libraryDir.appendingPathComponent("Sounds", isDirectory: true)
    if !FileManager.default.fileExists(atPath: soundsDir.path) {
      try FileManager.default.createDirectory(at: soundsDir, withIntermediateDirectories: true)
    }
    return soundsDir
  }

  private func loadData(from uriString: String) throws -> Data {
    if uriString.hasPrefix("/") {
      return try Data(contentsOf: URL(fileURLWithPath: uriString))
    }
    if let url = URL(string: uriString) {
      return try Data(contentsOf: url)
    }
    throw WavRenderError.invalidUri(uriString)
  }

  private func readUInt16LE(_ data: Data, at offset: Int) -> UInt16 {
    return UInt16(data[offset]) | (UInt16(data[offset + 1]) << 8)
  }

  private func readUInt32LE(_ data: Data, at offset: Int) -> UInt32 {
    return UInt32(data[offset])
      | (UInt32(data[offset + 1]) << 8)
      | (UInt32(data[offset + 2]) << 16)
      | (UInt32(data[offset + 3]) << 24)
  }

  private func parseWavPcm16(_ data: Data) throws -> ParsedWav {
    if data.count < 44 {
      throw WavRenderError.invalidWavFormat("Buffer shorter than 44 bytes")
    }
    let riff = String(data: data.subdata(in: 0..<4), encoding: .ascii)
    let wave = String(data: data.subdata(in: 8..<12), encoding: .ascii)
    guard riff == "RIFF", wave == "WAVE" else {
      throw WavRenderError.invalidWavFormat("Missing RIFF/WAVE header")
    }

    var offset = 12
    var audioFormat: UInt16 = 0
    var channels: UInt16 = 0
    var sampleRate: UInt32 = 0
    var bitsPerSample: UInt16 = 0
    var dataOffset = -1
    var dataSize = 0

    while offset + 8 <= data.count {
      let chunkId = String(data: data.subdata(in: offset..<(offset + 4)), encoding: .ascii) ?? ""
      let chunkSize = Int(readUInt32LE(data, at: offset + 4))
      let chunkDataStart = offset + 8

      if chunkId == "fmt " && chunkDataStart + 16 <= data.count {
        audioFormat = readUInt16LE(data, at: chunkDataStart)
        channels = readUInt16LE(data, at: chunkDataStart + 2)
        sampleRate = readUInt32LE(data, at: chunkDataStart + 4)
        bitsPerSample = readUInt16LE(data, at: chunkDataStart + 14)
      } else if chunkId == "data" {
        dataOffset = chunkDataStart
        dataSize = min(chunkSize, data.count - chunkDataStart)
        break
      }

      offset = chunkDataStart + chunkSize + (chunkSize % 2)
    }

    guard audioFormat == 1, bitsPerSample == 16, channels >= 1, channels <= 2, dataOffset >= 0 else {
      throw WavRenderError.invalidWavFormat(
        "format=\(audioFormat), bits=\(bitsPerSample), ch=\(channels)"
      )
    }

    let sampleCount = dataSize / 2
    var samples = [Int16](repeating: 0, count: sampleCount)
    data.withUnsafeBytes { rawBuffer in
      guard let basePtr = rawBuffer.baseAddress else { return }
      for i in 0..<sampleCount {
        let byteOffset = dataOffset + i * 2
        let low = UInt16(basePtr.load(fromByteOffset: byteOffset, as: UInt8.self))
        let high = UInt16(basePtr.load(fromByteOffset: byteOffset + 1, as: UInt8.self))
        samples[i] = Int16(bitPattern: low | (high << 8))
      }
    }

    return ParsedWav(sampleRate: Int(sampleRate), channels: Int(channels), samples: samples)
  }

  private func toMono(samples: [Int16], channels: Int) -> [Int16] {
    if channels == 1 { return samples }
    let frames = samples.count / channels
    var mono = [Int16](repeating: 0, count: frames)
    for i in 0..<frames {
      var sum = 0
      for c in 0..<channels {
        sum += Int(samples[i * channels + c])
      }
      mono[i] = clampInt16(Double(sum) / Double(channels))
    }
    return mono
  }

  private func resampleMono(samples: [Int16], srcRate: Int, dstRate: Int) -> [Int16] {
    if srcRate == dstRate || samples.isEmpty { return samples }
    let ratio = Double(srcRate) / Double(dstRate)
    let outCount = max(1, Int((Double(samples.count) / ratio).rounded()))
    var out = [Int16](repeating: 0, count: outCount)
    for j in 0..<outCount {
      let pos = Double(j) * ratio
      let i0 = Int(pos)
      let i1 = min(i0 + 1, samples.count - 1)
      let frac = pos - Double(i0)
      let val = Double(samples[i0]) + frac * Double(samples[i1] - samples[i0])
      out[j] = clampInt16(val)
    }
    return out
  }

  private func processSamples(samples: [Int16], speed: Double, volumePercent: Int) -> [Int16] {
    if samples.isEmpty { return [] }
    let gain = Double(volumePercent) / 100.0
    let outCount = max(1, Int((Double(samples.count) / speed).rounded()))
    var out = [Int16](repeating: 0, count: outCount)
    for j in 0..<outCount {
      let pos = Double(j) * speed
      let i0 = Int(pos)
      let i1 = min(i0 + 1, samples.count - 1)
      let frac = pos - Double(i0)
      let interp = Double(samples[i0]) + frac * Double(samples[i1] - samples[i0])
      out[j] = clampInt16(interp * gain)
    }
    return out
  }

  private func clampInt16(_ value: Double) -> Int16 {
    let rounded = Int(value.rounded())
    return Int16(max(-32768, min(32767, rounded)))
  }

  private func encodeWavPcm16Mono(samples: [Int16], sampleRate: Int) -> Data {
    let dataBytes = samples.count * 2
    var out = Data(capacity: 44 + dataBytes)

    func appendAscii(_ str: String) {
      out.append(contentsOf: str.utf8)
    }
    func appendUInt32LE(_ val: UInt32) {
      var le = val.littleEndian
      out.append(Data(bytes: &le, count: 4))
    }
    func appendUInt16LE(_ val: UInt16) {
      var le = val.littleEndian
      out.append(Data(bytes: &le, count: 2))
    }

    appendAscii("RIFF")
    appendUInt32LE(UInt32(36 + dataBytes))
    appendAscii("WAVE")
    appendAscii("fmt ")
    appendUInt32LE(16)
    appendUInt16LE(1)
    appendUInt16LE(1)
    appendUInt32LE(UInt32(sampleRate))
    appendUInt32LE(UInt32(sampleRate * 2))
    appendUInt16LE(2)
    appendUInt16LE(16)
    appendAscii("data")
    appendUInt32LE(UInt32(dataBytes))

    for sample in samples {
      var le = sample.littleEndian
      out.append(Data(bytes: &le, count: 2))
    }

    return out
  }
}
