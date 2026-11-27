' Runs the courier watcher with no window. Used by "Start with Windows.cmd".
' Output goes to courier-console.log in this folder. Stop it with "Stop courier.cmd".
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = fso.GetParentFolderName(WScript.ScriptFullName)
sh.Run "cmd /c node courier.mjs watch >> courier-console.log 2>&1", 0, False
