# The flow in the README: a decision saved inside the turn, recalled in a new conversation, and forgotten.
# Recorded with vhs (https://github.com/charmbracelet/vhs) from the repository's root, after `pnpm demo --force`,
# with `.demo/app` trusted in Claude Code: `vhs docs/assets/kioku-flow.tape`. It is a real session on the demo's
# brains, so each recording differs, costs some cents and writes to the demo: rebuild it afterwards. Sam has a Rule
# to be answered in Spanish, which the agent keeps; for a recording in English, retire it in the demo first, from
# `.demo/app`: `kioku page retire rules/answer-in-spanish-code-and-docs-in-english.md --brain sam/brain`.
# What is hidden is the model's wait, and a redraw of the screen before each line is typed: without it the recorder
# leaves letters of the line before in the one being typed.
Output docs/assets/kioku-flow.gif
Set Shell bash
Set FontSize 15
Set Width 1100
Set Height 760
Set Padding 16
Set TypingSpeed 28ms
Hide
Type "cd .demo/app && unset CLAUDECODE CLAUDE_CODE_ENTRYPOINT CLAUDE_CONFIG_DIR && clear && claude --model opus"
Enter
Sleep 10s
Ctrl+L
Sleep 1s
Show
Sleep 1500ms
Type "FYI, the team just decided that order exports move from CSV to Parquet, because Initech's warehouse ingests Parquet natively. Nothing to code yet."
Sleep 800ms
Enter
Sleep 2500ms
Hide
Sleep 40s
Show
Sleep 5s
Hide
Ctrl+L
Sleep 1s
Show
Sleep 500ms
Type "/clear"
Sleep 600ms
Enter
Sleep 3s
Hide
Ctrl+L
Sleep 1s
Show
Sleep 500ms
Type "In what format do we export orders for Initech? One line."
Sleep 800ms
Enter
Sleep 2500ms
Hide
Sleep 35s
Show
Sleep 5s
Hide
Ctrl+L
Sleep 1s
Show
Sleep 500ms
Type "That was reversed this morning. Forget that decision."
Sleep 800ms
Enter
Sleep 2500ms
Hide
Sleep 40s
Show
Sleep 6s
