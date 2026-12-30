Option Explicit
' Start the local Live Coach server on demand, or reuse a healthy running one.
' ASCII only: Windows Script Host reads this file using the system ANSI code page.
Dim shell, fso, here, rootDir, desktopExe, nodeExe, serverScript, url, http, healthy, i
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(here)
desktopExe = rootDir & "\desktop\LoLCoach.exe"
If fso.FileExists(desktopExe) Then
  shell.Run """" & desktopExe & """", 1, False
  WScript.Quit 0
End If
nodeExe = rootDir & "\runtime\node.exe"
serverScript = rootDir & "\live-coach\server.mjs"
url = "http://127.0.0.1:8768/"
If Not fso.FileExists(nodeExe) Then
  MsgBox "Bundled Node runtime not found: " & nodeExe, 16, "LoL Live Coach"
  WScript.Quit 1
End If
If Not fso.FileExists(serverScript) Then
  MsgBox "Coach server not found: " & serverScript, 16, "LoL Live Coach"
  WScript.Quit 1
End If

Function IsHealthy()
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 300, 300, 300, 700
  http.Open "GET", url & "api/health", False
  http.Send
  Dim ok
  ok = (Err.Number = 0 And http.Status = 200 And InStr(1, http.responseText, Chr(34) & "app" & Chr(34) & ":" & Chr(34) & "live-coach" & Chr(34), 1) > 0)
  If Err.Number <> 0 Then ok = False
  Err.Clear
  On Error GoTo 0
  IsHealthy = ok
End Function

If Not IsHealthy() Then
  ' The coach binds only to 127.0.0.1:8768. Its game data source is fixed at 127.0.0.1:2999.
  shell.Run """" & nodeExe & """ """ & serverScript & """ --no-open", 0, False
End If

healthy = False
For i = 1 To 40
  If IsHealthy() Then
    healthy = True
    Exit For
  End If
  WScript.Sleep 250
Next
If Not healthy Then
  MsgBox "The local coach could not start on port 8768. Check whether another app is using that port.", 16, "LoL Live Coach"
  WScript.Quit 1
End If
shell.Run "rundll32.exe url.dll,FileProtocolHandler " & url, 1, False
