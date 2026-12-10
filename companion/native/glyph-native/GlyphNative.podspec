require 'json'
package = JSON.parse(File.read(File.join(__dir__, 'package.json')))
Pod::Spec.new do |s|
  s.name = 'GlyphNative'
  s.version = package['version']
  s.summary = package['description']
  s.license = package['license']
  s.homepage = 'https://github.com/gabrielevierti'
  s.author = 'Gabriele Vierti'
  s.source = { :git => 'https://github.com/gabrielevierti/glyphOS.git', :tag => s.version.to_s }
  s.source_files = 'ios/Sources/**/*.swift'
  s.ios.deployment_target = '16.0'
  s.dependency 'Capacitor'
  s.vendored_frameworks = 'ios/Frameworks/llama.xcframework'
  s.swift_version = '5.9'
  # Whisper on the phone (Whisper.swift): WhisperKit comes by Swift Package Manager (Package.swift);
  # CocoaPods builds are not supported for it.
end
