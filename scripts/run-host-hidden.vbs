Option Explicit

If WScript.Arguments.Count <> 1 Then WScript.Quit 2
Dim service, files, shell, runner, powershell, command
service = WScript.Arguments(0)
If service <> "public-room" And service <> "discord-public" Then WScript.Quit 2

Set files = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
runner = files.BuildPath(files.GetParentFolderName(WScript.ScriptFullName), "run-host-service.ps1")
powershell = files.BuildPath(shell.ExpandEnvironmentStrings("%SystemRoot%"), "System32\WindowsPowerShell\v1.0\powershell.exe")
command = Chr(34) & powershell & Chr(34) & " -NoProfile -NonInteractive -ExecutionPolicy Bypass -File " & Chr(34) & runner & Chr(34) & " -Service " & service
WScript.Quit shell.Run(command, 0, True)
