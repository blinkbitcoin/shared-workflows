# frozen_string_literal: true

# bashcov 4.0.3's lexer can read a multiline construct that ends a file as
# reaching one line past it (a backslash continuation of quoted strings on the
# last lines, as in scripts/security/sarif-upload-skipped.sh), and then fails
# on the line that is not there. There is nothing past the end to mark.
require "bashcov/lexer"

module Bashcov
  # Skips the line past the end instead of failing on it.
  module LexerGuard
  private

    def mark_line(line, lineno)
      super unless line.nil?
    end
  end
  Lexer.prepend(LexerGuard)
end
