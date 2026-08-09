Set shell = CreateObject("WScript.Shell")
projectDir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
shell.Run "cmd.exe /c cd /d """ & projectDir & """ && npm.cmd run ui > logs\ui-server.out.log 2> logs\ui-server.err.log", 0, False
WScript.Sleep 2500
shell.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & projectDir & "\scripts\open-edge.ps1""", 0, False
