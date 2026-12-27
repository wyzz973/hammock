import Foundation

/// 时限放宽几倍。平常不放宽；共用的虚拟机比真机慢好几倍，由环境变量说（见 .github/workflows/ci.yml）。
/// 只用在“最多多久”上。做得对不对、最少多久，哪儿都一样。
let slack = ProcessInfo.processInfo.environment["HAMMOCK_TEST_SLACK"].flatMap(Double.init).map { max(1, $0) } ?? 1
