# Line and branch coverage of the Ruby the package ships: the Fastfile and
# fastlane/lanes/*.rb, never the tests. lanes_test.rb requires this file before
# anything else, so SimpleCov is running before the first lane file is loaded.
#
# The suite and its child processes contribute. The suite requires the lane
# files. A few tests start real fastlane on the package Fastfile in a child
# process (run_real_fastlane), the only place the Fastfile is loaded; fastlane
# evaluates the Fastfile and its imports with `eval`, so eval coverage is on, and
# each child requires this file through RUBYOPT (LaneCoverage.child_env) and
# writes its results for the suite to merge. Only the suite formats the report
# and holds the floor.
#
# The results go to .coverage/fastlane at the repository root (ignored by git),
# kept apart from any other suite's coverage.
require 'fileutils'
require 'simplecov'
require 'simplecov-html'

module LaneCoverage
  ROOT = File.expand_path('..', __dir__)
  DIR = File.expand_path('../../../../.coverage/fastlane', __dir__)
  CHILD = 'FASTLANE_COVERAGE_CHILD'

  # The floor, the measured coverage rounded down. A threshold is never lowered.
  # The one branch short of 100%: `require 'supply' unless defined?(Supply)` in
  # lanes/android.rb, whose require runs only inside real fastlane, and loading
  # the real supply here would replace the double the halt tests depend on.
  MINIMUM = { line: 100, branch: 99 }.freeze

  # The environment a child process that loads the lanes runs with, so what it
  # covers counts too.
  def self.child_env
    { CHILD => '1', 'RUBYOPT' => [ENV.fetch('RUBYOPT', nil), "-r#{__FILE__}"].compact.join(' ') }
  end

  def self.child?
    ENV[CHILD] == '1'
  end

  # A run narrowed to some tests (`-n`, `--name`, `-e`, `--exclude`) cannot meet
  # a floor set for the whole suite, so only a full run is held to it.
  def self.full_run?
    ARGV.none? { |arg| arg.match?(/\A(-n|--name|-e|--exclude)/) }
  end

  # The child loads the package through the app's node_modules symlink, as an
  # app does, and fastlane names each file it evaluates by its path relative to
  # the app's fastlane/ folder (fastlane/fast_file.rb, `parse`), while the child
  # ends in the app's root. Resolving the names to the real files lets the suite
  # merge them with its own.
  module RealPaths
    def result(...)
      super.transform_keys do |path|
        real = [Dir.pwd, File.join(Dir.pwd, 'fastlane')].map { |base| File.expand_path(path.to_s, base) }
                                                         .find { |candidate| File.file?(candidate) }
        real ? File.realpath(real) : path
      end
    end
  end

  # Each file below 100%, with its uncovered lines and the lines of its missed
  # branches, so a failing floor says where to look without opening the HTML.
  class Report
    def format(result)
      line = result.coverage_statistics[:line]
      branch = result.coverage_statistics[:branch]
      puts Kernel.format('Lane coverage: %<line>.2f%% lines (%<lc>d/%<lt>d), %<branch>.2f%% branches (%<bc>d/%<bt>d)',
                  line: line.percent, lc: line.covered, lt: line.total,
                  branch: branch.percent, bc: branch.covered, bt: branch.total)
      result.files.each do |file|
        lines = file.missed_lines.map(&:line_number)
        branches = file.missed_branches.map(&:report_line).uniq.sort
        next if lines.empty? && branches.empty?

        puts "  #{file.project_filename.delete_prefix('/')}"
        puts "    lines: #{ranges(lines)}" unless lines.empty?
        puts "    branches at: #{ranges(branches)}" unless branches.empty?
      end
      puts "HTML report: #{File.join(DIR, 'index.html')}"
    end

    private

    def ranges(numbers)
      numbers.slice_when { |a, b| b != a + 1 }
             .map { |run| run.size == 1 ? run.first.to_s : "#{run.first}-#{run.last}" }
             .join(', ')
    end
  end
end

# A stale result from an earlier run must not be merged into this one.
FileUtils.rm_rf(LaneCoverage::DIR) unless LaneCoverage.child?
Coverage.singleton_class.prepend(LaneCoverage::RealPaths) if LaneCoverage.child?

SimpleCov.start do
  root LaneCoverage::ROOT
  coverage_dir LaneCoverage::DIR
  enable_coverage :branch
  enable_coverage :eval
  cover '{Fastfile,lanes/*.rb}'
  if LaneCoverage.child?
    command_name "fastlane #{Process.pid}" # one result per child, or each overwrites the last
    finalize_merge false
    formatters []
    # Stored even when fastlane exits with an error, which SimpleCov otherwise
    # skips: a lane refusing to start is one of the paths under test.
    at_exit { SimpleCov.result }
  else
    command_name 'lanes_test'
    formatters [SimpleCov::Formatter::HTMLFormatter, LaneCoverage::Report]
    minimum_coverage(**LaneCoverage::MINIMUM) if LaneCoverage.full_run?
  end
end
