# frozen_string_literal: true

# Merges the line hits bashcov-run.rb wrote, one JSON file per bats file, into
# the line coverage of every bash script under ROOT/scripts: one row per script
# (lines run, lines bash executes, percent, the lines no test ran) and the
# total. A script no test ran at all is in the table at 0%, its lines counted
# by bashcov's own lexer, so a new untested script lowers the total.
#
# Usage: ruby coverage-report.rb ROOT PARTS_DIR REPORT TOTAL_FLOOR FILE_FLOOR
#
# Writes the table to REPORT and prints it, lowest first. Exits 1 when the
# total is below TOTAL_FLOOR percent or a script is below FILE_FLOOR percent,
# naming each; both floors are only ever raised.
require "json"
require "pathname"
require "bashcov"
require_relative "lexer-guard"

root, parts, report, total_floor, file_floor = ARGV
abort "usage: coverage-report.rb ROOT PARTS_DIR REPORT TOTAL_FLOOR FILE_FLOOR" if file_floor.nil?

root = Pathname.new(root).realpath
total_floor = Float(total_floor)
file_floor = Float(file_floor)

hits = Hash.new { |hash, key| hash[key] = [] }
Dir.glob(File.join(parts, "*.json")).sort.each do |part|
  JSON.parse(File.read(part)).each do |path, lines|
    merged = hits[path]
    lines.each_with_index do |count, index|
      next if count.nil?

      merged[index] = (merged[index] || 0) + count
    end
  end
end

# The line numbers 1, 2, 3, 5, 9, 10 as "1-3, 5, 9-10".
def ranges(numbers)
  numbers.slice_when { |a, b| b != a + 1 }.map { |run| run.size == 1 ? run.first.to_s : "#{run.first}-#{run.last}" }.join(", ")
end

rows = Dir.glob(root.join("scripts/**/*.sh").to_s).sort.map do |path|
  # The lexer decides which lines bash executes: it marks a line nil when it is
  # not one (a comment, `fi`, `done`) and 0 when it is but did not run.
  lines = (hits[path] || []).dup
  Bashcov::Lexer.new(path, lines).complete_coverage
  relevant = lines.each_with_index.reject { |count, _| count.nil? }
  missed = relevant.select { |count, _| count.zero? }.map { |_, index| index + 1 }
  covered = relevant.size - missed.size
  percent = relevant.empty? ? 100.0 : 100.0 * covered / relevant.size
  { file: Pathname.new(path).relative_path_from(root).to_s, covered: covered, relevant: relevant.size, percent: percent, missed: missed }
end

covered = rows.sum { |row| row[:covered] }
relevant = rows.sum { |row| row[:relevant] }
total = relevant.zero? ? 100.0 : 100.0 * covered / relevant

table = rows.sort_by { |row| [row[:percent], row[:file]] }.map do |row|
  line = format("%6.2f%%  %5d/%-5d  %s", row[:percent], row[:covered], row[:relevant], row[:file])
  row[:missed].empty? ? line : "#{line}\n           not run: #{ranges(row[:missed])}"
end
table << format("%6.2f%%  %5d/%-5d  total over %d scripts", total, covered, relevant, rows.size)
File.write(report, "#{table.join("\n")}\n")
puts table

failures = rows.select { |row| row[:percent] < file_floor }.map do |row|
  format("::error file=%s::%s has %.2f%% line coverage, below the floor of %.2f%% for each script", row[:file], row[:file], row[:percent], file_floor)
end
failures << format("::error::the scripts' line coverage is %.2f%%, below the floor of %.2f%%", total, total_floor) if total < total_floor
puts failures
exit(failures.empty? ? 0 : 1)
