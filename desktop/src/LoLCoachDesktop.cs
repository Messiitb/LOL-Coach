using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace LoLCoach.Desktop
{
    internal static class Program
    {
        internal const string AppTitle = "LOL Coach";
        internal const string ExpectedVersion = "3.3.2";
        internal const string UpdateManifestUrl = "https://github.com/Messiitb/LOL-Coach/releases/latest/download/update.json";
        internal const string BaseUrl = "http://127.0.0.1:8768/";
        internal const string HudUrl = "http://127.0.0.1:8768/hud.html";
        internal const string OverlayUrl = "http://127.0.0.1:8768/overlay.html";
        internal const string ShopUrl = "http://127.0.0.1:8768/shop.html";
        internal const string BpUrl = "http://127.0.0.1:8768/?bpwin=1";

        [STAThread]
        private static void Main(string[] args)
        {
            if (args != null && args.Length >= 2 && args[0] == "--update-selftest")
            {
                UpdateManager.RunSelfTest(args);
                return;
            }
            bool createdNew;
            using (var mutex = new Mutex(true, @"Local\LoLCoachDesktop.SingleInstance", out createdNew))
            {
                if (!createdNew)
                {
                    IntPtr hwnd = NativeMethods.FindWindow(null, AppTitle);
                    if (hwnd != IntPtr.Zero)
                    {
                        NativeMethods.ShowWindow(hwnd, 9);
                        NativeMethods.SetForegroundWindow(hwnd);
                    }
                    return;
                }

                try
                {
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    string root = FindRoot();
                    if (root == null)
                    {
                        MessageBox.Show(
                            "找不到 LOL Coach 所需的本机文件。\n\n请保持 D:\\LoL-ADC-Training 文件夹完整，并从桌面快捷方式启动。",
                            AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                        return;
                    }
                    if (UpdateManager.TryApplyPendingOnStartup(root))
                    {
                        return;
                    }
                    Application.Run(new MainForm(root));
                }
                finally
                {
                    try { mutex.ReleaseMutex(); } catch { }
                }
            }
        }

        private static string FindRoot()
        {
            string dir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            for (int i = 0; i < 5 && !string.IsNullOrEmpty(dir); i++)
            {
                if (File.Exists(Path.Combine(dir, "runtime\\node.exe")) &&
                    File.Exists(Path.Combine(dir, "live-coach\\server.mjs")))
                    return dir;
                dir = Path.GetDirectoryName(dir);
            }
            return null;
        }
    }

    internal sealed class UpdateInfo
    {
        internal string Version = "";
        internal string Title = "";
        internal readonly List<string> Notes = new List<string>();
        internal string Url = "";
        internal string Sha256 = "";
        internal string PageUrl = "";
        internal string PublishedAt = "";
        internal long Size;
    }

    internal sealed class UpdateCheckOutcome
    {
        internal bool Ok;
        internal string Error = "";
        internal string ErrorCode = "";
        internal UpdateInfo Info;
        internal bool HasUpdate;
        internal string CurrentVersion = Program.ExpectedVersion;
    }

    internal static class UpdateManager
    {
        internal static string ManifestUrl()
        {
            try
            {
                string env = Environment.GetEnvironmentVariable("LIVE_COACH_UPDATE_URL");
                if (!string.IsNullOrEmpty(env) && env.Trim().Length > 0) return env.Trim();
            }
            catch { }
            return Program.UpdateManifestUrl;
        }

        private static void EnsureTls()
        {
            try
            {
                ServicePointManager.SecurityProtocol = ServicePointManager.SecurityProtocol | SecurityProtocolType.Tls12;
            }
            catch { }
        }

        internal static int CompareVersions(string a, string b)
        {
            string[] pa = SplitVersion(a);
            string[] pb = SplitVersion(b);
            int n = Math.Max(pa.Length, pb.Length);
            for (int i = 0; i < n; i++)
            {
                long x = i < pa.Length ? ParseVersionPart(pa[i]) : 0;
                long y = i < pb.Length ? ParseVersionPart(pb[i]) : 0;
                if (x != y) return x < y ? -1 : 1;
            }
            return 0;
        }

        private static string[] SplitVersion(string v)
        {
            if (v == null) return new string[0];
            string s = v.Trim();
            if (s.StartsWith("v", StringComparison.OrdinalIgnoreCase)) s = s.Substring(1);
            return s.Split(new char[] { '.', '-', '+', ' ' }, StringSplitOptions.RemoveEmptyEntries);
        }

        private static long ParseVersionPart(string part)
        {
            long n = 0;
            int i = 0;
            while (i < part.Length && part[i] >= '0' && part[i] <= '9')
            {
                if (n < 100000000000L) n = n * 10 + (part[i] - '0');
                i++;
            }
            return n;
        }

        internal static bool IsValidVersion(string v)
        {
            if (string.IsNullOrEmpty(v)) return false;
            string s = v.Trim();
            if (s.StartsWith("v", StringComparison.OrdinalIgnoreCase)) s = s.Substring(1);
            if (s.Length == 0) return false;
            bool digit = false;
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (c >= '0' && c <= '9') { digit = true; continue; }
                if (c == '.') continue;
                return false;
            }
            return digit;
        }

        private static string GetStringValue(Dictionary<string, object> obj, string key)
        {
            object v;
            if (!obj.TryGetValue(key, out v) || v == null) return "";
            return Convert.ToString(v, CultureInfo.InvariantCulture) ?? "";
        }

        private static long GetLongValue(Dictionary<string, object> obj, string key)
        {
            object v;
            if (!obj.TryGetValue(key, out v) || v == null) return 0;
            try { return Convert.ToInt64(v, CultureInfo.InvariantCulture); }
            catch { return 0; }
        }

        private static string NormalizeHttpUrl(string raw)
        {
            string s = (raw ?? "").Trim();
            if (s.Length == 0) return "";
            Uri uri;
            if (!Uri.TryCreate(s, UriKind.Absolute, out uri)) return "";
            if (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp) return "";
            return uri.ToString();
        }

        private const string RepoPrefix = "https://github.com/Messiitb/LOL-Coach/";
        private const string ReleaseDownloadPrefix = "https://github.com/Messiitb/LOL-Coach/releases/download/";

        private static bool SameOrigin(string a, string b)
        {
            try
            {
                Uri ua = new Uri(a);
                Uri ub = new Uri(b);
                return string.Equals(ua.Scheme, ub.Scheme, StringComparison.OrdinalIgnoreCase)
                    && string.Equals(ua.Host, ub.Host, StringComparison.OrdinalIgnoreCase)
                    && ua.Port == ub.Port;
            }
            catch { return false; }
        }

        // 安装包下载地址必须来自官方 GitHub 仓库的 releases/download 路径；
        // 仅当清单地址本身被覆盖（--update-selftest 或 LIVE_COACH_UPDATE_URL 本地调试）时放宽为与清单同源。
        internal static bool IsTrustedDownloadUrl(string url, string manifestUrl)
        {
            string u = NormalizeHttpUrl(url);
            if (u.Length == 0) return false;
            string m = NormalizeHttpUrl(manifestUrl);
            if (m.Length == 0) return false;
            if (m.StartsWith(RepoPrefix, StringComparison.OrdinalIgnoreCase))
                return u.StartsWith(ReleaseDownloadPrefix, StringComparison.OrdinalIgnoreCase);
            return SameOrigin(u, m);
        }

        internal static bool IsTrustedPageUrl(string pageUrl, string manifestUrl)
        {
            string p = NormalizeHttpUrl(pageUrl);
            if (p.Length == 0) return false;
            string m = NormalizeHttpUrl(manifestUrl);
            if (m.Length == 0) return false;
            if (m.StartsWith(RepoPrefix, StringComparison.OrdinalIgnoreCase))
                return p.StartsWith(RepoPrefix, StringComparison.OrdinalIgnoreCase);
            return SameOrigin(p, m);
        }

        private static string DescribeNetError(Exception ex)
        {
            WebException wex = ex as WebException;
            if (wex != null)
            {
                HttpWebResponse resp = wex.Response as HttpWebResponse;
                if (resp != null && (int)resp.StatusCode == 404)
                    return "更新服务器上还没有可用的更新清单（可能尚未发布新版本）。";
                if (wex.Status == WebExceptionStatus.Timeout)
                    return "连接更新服务器超时，请检查网络后重试。";
                if (wex.Status == WebExceptionStatus.NameResolutionFailure ||
                    wex.Status == WebExceptionStatus.ConnectFailure ||
                    wex.Status == WebExceptionStatus.TrustFailure ||
                    wex.Status == WebExceptionStatus.SecureChannelFailure)
                    return "无法连接更新服务器（github.com），请检查网络或代理设置后重试。";
                return "无法连接更新服务器（github.com），请检查网络后重试。";
            }
            return ex.Message;
        }

        private static string HttpGetText(string url, int timeoutMs)
        {
            EnsureTls();
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            req.AllowAutoRedirect = true;
            req.KeepAlive = false;
            req.Proxy = null;
            req.UserAgent = "LOLCoach/" + Program.ExpectedVersion + " (+https://github.com/Messiitb/LOL-Coach)";
            req.Accept = "application/json, text/plain, */*";
            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            using (Stream stream = resp.GetResponseStream())
            using (StreamReader sr = new StreamReader(stream, Encoding.UTF8))
            {
                return sr.ReadToEnd();
            }
        }

        internal static UpdateInfo ParseManifest(string text, out string error)
        {
            error = "";
            if (string.IsNullOrEmpty(text)) { error = "更新清单内容为空"; return null; }
            Dictionary<string, object> obj = null;
            try
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 1024 * 1024;
                obj = ser.DeserializeObject(text) as Dictionary<string, object>;
            }
            catch { error = "更新清单不是合法 JSON"; return null; }
            if (obj == null) { error = "更新清单格式不正确"; return null; }
            UpdateInfo info = new UpdateInfo();
            info.Version = (GetStringValue(obj, "version") ?? "").Trim();
            if (info.Version.StartsWith("v", StringComparison.OrdinalIgnoreCase)) info.Version = info.Version.Substring(1);
            if (!IsValidVersion(info.Version)) { error = "更新清单缺少有效的版本号"; return null; }
            info.Title = GetStringValue(obj, "title").Trim();
            info.Url = NormalizeHttpUrl(GetStringValue(obj, "url"));
            info.PageUrl = NormalizeHttpUrl(GetStringValue(obj, "pageUrl"));
            if (info.PageUrl.Length == 0) info.PageUrl = NormalizeHttpUrl(GetStringValue(obj, "htmlUrl"));
            info.Sha256 = GetStringValue(obj, "sha256").Trim().ToLowerInvariant();
            if (info.Sha256.Length > 0 && !Regex.IsMatch(info.Sha256, "^[0-9a-f]{64}$")) info.Sha256 = "";
            info.PublishedAt = GetStringValue(obj, "publishedAt").Trim();
            info.Size = GetLongValue(obj, "size");
            if (info.Size < 0) info.Size = 0;
            object notesRaw = null;
            obj.TryGetValue("notes", out notesRaw);
            if (notesRaw != null)
            {
                string notesStr = notesRaw as string;
                if (notesStr != null)
                {
                    string[] lines = notesStr.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
                    for (int i = 0; i < lines.Length && info.Notes.Count < 12; i++)
                    {
                        string line = lines[i].Trim();
                        if (line.Length > 0) info.Notes.Add(line);
                    }
                }
                else
                {
                    IEnumerable en = notesRaw as IEnumerable;
                    if (en != null)
                    {
                        foreach (object item in en)
                        {
                            if (item == null) continue;
                            string line = Convert.ToString(item, CultureInfo.InvariantCulture);
                            if (line != null && line.Trim().Length > 0) info.Notes.Add(line.Trim());
                            if (info.Notes.Count >= 12) break;
                        }
                    }
                }
            }
            return info;
        }

        internal static UpdateCheckOutcome Check(string manifestUrl)
        {
            UpdateCheckOutcome outcome = new UpdateCheckOutcome();
            outcome.CurrentVersion = Program.ExpectedVersion;
            string normalized = NormalizeHttpUrl(manifestUrl);
            if (normalized.Length == 0)
            {
                outcome.Ok = false;
                outcome.ErrorCode = "UPDATE_MANIFEST_URL";
                outcome.Error = "更新清单地址无效。";
                return outcome;
            }
            try
            {
                string text = HttpGetText(normalized, 15000);
                string perr;
                UpdateInfo info = ParseManifest(text, out perr);
                if (info == null)
                {
                    outcome.Ok = false;
                    outcome.ErrorCode = "UPDATE_MANIFEST_INVALID";
                    outcome.Error = perr;
                    return outcome;
                }
                if (info.Url.Length > 0 && !IsTrustedDownloadUrl(info.Url, normalized))
                    info.Url = "";
                if (info.PageUrl.Length > 0 && !IsTrustedPageUrl(info.PageUrl, normalized))
                    info.PageUrl = "";
                outcome.Ok = true;
                outcome.Info = info;
                outcome.HasUpdate = CompareVersions(info.Version, Program.ExpectedVersion) > 0;
                return outcome;
            }
            catch (Exception ex)
            {
                outcome.Ok = false;
                outcome.ErrorCode = "UPDATE_NETWORK";
                outcome.Error = DescribeNetError(ex);
                return outcome;
            }
        }

        internal static bool Download(string url, string destPath, long expectedSize, Action<long, long> onProgress, out string error)
        {
            return Download(url, destPath, expectedSize, onProgress, CancellationToken.None, out error);
        }

        internal static bool Download(string url, string destPath, long expectedSize, Action<long, long> onProgress, CancellationToken token, out string error)
        {
            error = "";
            string normalized = NormalizeHttpUrl(url);
            if (normalized.Length == 0) { error = "更新清单缺少有效的安装包下载地址。"; return false; }
            if (token.IsCancellationRequested) { error = ""; return false; }
            string part = destPath + ".part";
            try
            {
                string dir = Path.GetDirectoryName(destPath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
                if (File.Exists(part)) File.Delete(part);
                EnsureTls();
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(normalized);
                req.Method = "GET";
                req.Timeout = 30000;
                req.ReadWriteTimeout = 30000;
                req.AllowAutoRedirect = true;
                req.KeepAlive = false;
                req.Proxy = null;
                req.UserAgent = "LOLCoach/" + Program.ExpectedVersion + " (+https://github.com/Messiitb/LOL-Coach)";
                using (token.Register(delegate { try { req.Abort(); } catch { } }))
                {
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    using (Stream input = resp.GetResponseStream())
                    using (FileStream output = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None))
                    {
                        long total = resp.ContentLength > 0 ? resp.ContentLength : expectedSize;
                        byte[] buffer = new byte[131072];
                        long received = 0;
                        DateTime lastReport = DateTime.MinValue;
                        int n;
                        while ((n = ReadWithCancellation(input, buffer, token)) > 0)
                        {
                            if (token.IsCancellationRequested) throw new OperationCanceledException(token);
                            output.Write(buffer, 0, n);
                            received += n;
                            if (onProgress != null)
                            {
                                DateTime now = DateTime.UtcNow;
                                if ((now - lastReport).TotalMilliseconds >= 250)
                                {
                                    lastReport = now;
                                    onProgress(received, total);
                                }
                            }
                        }
                        if (token.IsCancellationRequested) throw new OperationCanceledException(token);
                        if (onProgress != null) onProgress(received, total);
                        if (expectedSize > 0 && received != expectedSize)
                        {
                            error = "下载的安装包大小与更新清单不一致（可能下载不完整），请重试。";
                            output.Close();
                            try { File.Delete(part); } catch { }
                            return false;
                        }
                    }
                }
                if (token.IsCancellationRequested)
                {
                    error = "";
                    try { if (File.Exists(part)) File.Delete(part); } catch { }
                    return false;
                }
                if (File.Exists(destPath)) File.Delete(destPath);
                File.Move(part, destPath);
                return true;
            }
            catch (OperationCanceledException)
            {
                try { if (File.Exists(part)) File.Delete(part); } catch { }
                error = "";
                return false;
            }
            catch (WebException wex)
            {
                try { if (File.Exists(part)) File.Delete(part); } catch { }
                if (token.IsCancellationRequested || wex.Status == WebExceptionStatus.RequestCanceled)
                {
                    error = "";
                    return false;
                }
                error = "下载更新失败：" + DescribeNetError(wex);
                return false;
            }
            catch (Exception ex)
            {
                try { if (File.Exists(part)) File.Delete(part); } catch { }
                if (token.IsCancellationRequested)
                {
                    error = "";
                    return false;
                }
                error = "下载更新失败：" + DescribeNetError(ex);
                return false;
            }
        }

        private static int ReadWithCancellation(Stream input, byte[] buffer, CancellationToken token)
        {
            // 每 250ms 检查一次取消标记，同时在 token 取消时通过 HttpWebRequest.Abort 中断底层读取。
            Task<int> read = input.ReadAsync(buffer, 0, buffer.Length, token);
            while (!read.IsCompleted)
            {
                if (token.IsCancellationRequested)
                {
                    try { read.Wait(50); } catch { }
                    throw new OperationCanceledException(token);
                }
                try
                {
                    if (read.Wait(250)) break;
                }
                catch (AggregateException)
                {
                    if (token.IsCancellationRequested) throw new OperationCanceledException(token);
                }
            }
            return read.GetAwaiter().GetResult();
        }

        internal static bool VerifyFile(string path, long expectedSize, string expectedSha256, out string actualSha256, out string error)
        {
            actualSha256 = "";
            error = "";
            if (string.IsNullOrEmpty(expectedSha256) || !Regex.IsMatch(expectedSha256, "^[0-9a-fA-F]{64}$"))
            {
                error = "更新清单缺少有效的 SHA256 校验值，无法验证安装包。";
                return false;
            }
            try
            {
                FileInfo fi = new FileInfo(path);
                if (!fi.Exists) { error = "下载的安装包不存在。"; return false; }
                if (expectedSize > 0 && fi.Length != expectedSize)
                {
                    error = "安装包大小与更新清单不一致，文件可能损坏。";
                    return false;
                }
                using (SHA256 sha = SHA256.Create())
                using (FileStream fs = File.OpenRead(path))
                {
                    byte[] hash = sha.ComputeHash(fs);
                    StringBuilder sb = new StringBuilder(hash.Length * 2);
                    for (int i = 0; i < hash.Length; i++) sb.Append(hash[i].ToString("x2", CultureInfo.InvariantCulture));
                    actualSha256 = sb.ToString();
                }
                if (!string.Equals(actualSha256, expectedSha256.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    error = "安装包 SHA256 校验失败，文件可能损坏或已被篡改，已停止更新。";
                    return false;
                }
                return true;
            }
            catch (Exception ex)
            {
                error = "校验安装包失败：" + ex.Message;
                return false;
            }
        }

        internal static string ExtractAndLocate(string zipPath, string stagingDir, out string error)
        {
            error = "";
            try
            {
                if (Directory.Exists(stagingDir)) Directory.Delete(stagingDir, true);
                Directory.CreateDirectory(stagingDir);
                using (ZipArchive archive = ZipFile.OpenRead(zipPath))
                {
                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        string name = (entry.FullName ?? "").Replace('\\', '/');
                        if (name.Length == 0) continue;
                        if (name.StartsWith("/", StringComparison.Ordinal) || name.Contains(":"))
                        {
                            error = "更新包包含不安全的路径：" + name;
                            return null;
                        }
                        string[] segs = name.Split('/');
                        for (int i = 0; i < segs.Length; i++)
                        {
                            if (segs[i] == "..")
                            {
                                error = "更新包包含不安全的路径：" + name;
                                return null;
                            }
                        }
                    }
                }
                ZipFile.ExtractToDirectory(zipPath, stagingDir);
                string found = FindAppRoot(stagingDir, 0);
                if (found == null)
                {
                    error = "更新包缺少必要的程序文件（runtime\\node.exe 与 live-coach\\server.mjs）。";
                    return null;
                }
                return found;
            }
            catch (Exception ex)
            {
                error = "解压更新包失败：" + ex.Message;
                return null;
            }
        }

        private static string FindAppRoot(string dir, int depth)
        {
            if (depth > 3) return null;
            try
            {
                if (File.Exists(Path.Combine(dir, "runtime\\node.exe")) &&
                    File.Exists(Path.Combine(dir, "live-coach\\server.mjs")))
                    return dir;
                string[] subs = Directory.GetDirectories(dir);
                for (int i = 0; i < subs.Length; i++)
                {
                    string found = FindAppRoot(subs[i], depth + 1);
                    if (found != null) return found;
                }
            }
            catch { }
            return null;
        }

        private const string ApplyScriptSource =
@"param([string]$Root, [string]$Stage, [string]$AppPid, [string]$RestartExe, [string]$Log, [string]$Zip)
$ErrorActionPreference = 'Continue'
function Write-Log([string]$m) { try { Add-Content -LiteralPath $Log -Value ((Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + ' ' + $m) -Encoding UTF8 } catch {} }
Write-Log ('updater start pid=' + $AppPid + ' root=' + $Root + ' stage=' + $Stage)
try {
  $pending = Join-Path (Join-Path (Join-Path $Root 'live-coach-data') 'update') 'pending-update.json'
  if (Test-Path -LiteralPath $pending) { Remove-Item -LiteralPath $pending -Force -ErrorAction SilentlyContinue }
} catch {}
$oldPid = 0
try { $oldPid = [int]$AppPid } catch { $oldPid = 0 }
if ($oldPid -gt 0) {
  for ($i = 0; $i -lt 240; $i++) {
    $p = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
    if (-not $p) { break }
    Start-Sleep -Milliseconds 500
  }
}
Write-Log 'old app exited'
$rootPrefix = $Root.TrimEnd('\') + '\'
try {
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase) } | ForEach-Object {
    try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Write-Log ('stopped helper pid=' + $_.ProcessId + ' ' + $_.Name) } catch {}
  }
} catch { Write-Log ('stop helpers warning: ' + $_.Exception.Message) }
Start-Sleep -Milliseconds 900
$exclude = @('live-coach-data', 'reports', 'lol-vod', 'downloads', 'dist', 'logs', '.git', '.agent-teams')
$rc = 0
try {
  & robocopy.exe $Stage $Root /E /R:2 /W:1 /XD $exclude /NFL /NDL /NJH /NJS /NP | Out-Null
  $rc = $LASTEXITCODE
} catch { Write-Log ('robocopy error: ' + $_.Exception.Message); $rc = 16 }
Write-Log ('robocopy rc=' + $rc)
if ($rc -ge 8) {
  Write-Log 'update copy failed; relaunching current version'
  try { Start-Process -FilePath $RestartExe -WorkingDirectory $Root } catch { Write-Log ('relaunch failed: ' + $_.Exception.Message) }
  exit 1
}
try {
  $devDesktop = Join-Path $Root 'desktop'
  if ((Test-Path -LiteralPath (Join-Path $devDesktop 'LoLCoach.exe')) -and (Test-Path -LiteralPath (Join-Path $Stage 'LoLCoach.exe'))) {
    foreach ($f in @('LoLCoach.exe', 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll')) {
      $s = Join-Path $Stage $f
      if (Test-Path -LiteralPath $s) { Copy-Item -LiteralPath $s -Destination (Join-Path $devDesktop $f) -Force }
    }
  }
} catch { Write-Log ('dev desktop sync warning: ' + $_.Exception.Message) }
try { if ($Zip -and (Test-Path -LiteralPath $Zip)) { Remove-Item -LiteralPath $Zip -Force -ErrorAction SilentlyContinue } } catch {}
try { Remove-Item -LiteralPath $Stage -Recurse -Force -ErrorAction SilentlyContinue } catch {}
Write-Log ('update complete; launching ' + $RestartExe)
try { Start-Process -FilePath $RestartExe -WorkingDirectory $Root } catch { Write-Log ('relaunch failed: ' + $_.Exception.Message) }
exit 0
";

        internal static bool LaunchApply(string root, string stageAppRoot, int appPid, string restartExe, string zipPath, out string error)
        {
            error = "";
            try
            {
                string updateDir = Path.Combine(root, "live-coach-data", "update");
                Directory.CreateDirectory(updateDir);
                string scriptPath = Path.Combine(updateDir, "apply-update.ps1");
                string logPath = Path.Combine(updateDir, "update.log");
                File.WriteAllText(scriptPath, ApplyScriptSource, new UTF8Encoding(false));
                string ps = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell\\v1.0\\powershell.exe");
                if (!File.Exists(ps)) ps = "powershell.exe";
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = ps;
                psi.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + scriptPath + "\" -Root \"" + root.TrimEnd('\\') + "\" -Stage \"" + stageAppRoot.TrimEnd('\\') + "\" -AppPid " + appPid + " -RestartExe \"" + restartExe + "\" -Log \"" + logPath + "\" -Zip \"" + zipPath + "\"";
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.WorkingDirectory = root;
                Process.Start(psi);
                return true;
            }
            catch (Exception ex)
            {
                error = "无法启动更新安装程序：" + ex.Message;
                return false;
            }
        }

        internal sealed class DesktopUpdateSettings
        {
            internal bool AutoCheck = true;
            internal string IgnoredVersion = "";
            internal string LastCheckAt = "";
            internal UpdateInfo LastResult = null;
        }

        private static readonly object SettingsLock = new object();

        internal static string UpdateDir(string root)
        {
            return Path.Combine(root, "live-coach-data", "update");
        }

        internal static string SettingsPath(string root)
        {
            return Path.Combine(UpdateDir(root), "update-settings.json");
        }

        internal static string PendingPath(string root)
        {
            return Path.Combine(UpdateDir(root), "pending-update.json");
        }

        private static bool GetBoolValue(Dictionary<string, object> dict, string key, bool fallback)
        {
            object value;
            if (dict == null || !dict.TryGetValue(key, out value) || value == null) return fallback;
            try
            {
                if (value is bool) return (bool)value;
                string text = Convert.ToString(value, CultureInfo.InvariantCulture) ?? "";
                bool parsed;
                if (bool.TryParse(text.Trim(), out parsed)) return parsed;
                if (text.Trim() == "1") return true;
                if (text.Trim() == "0") return false;
            }
            catch { }
            return fallback;
        }

        internal static DesktopUpdateSettings LoadSettings(string root)
        {
            DesktopUpdateSettings settings = new DesktopUpdateSettings();
            lock (SettingsLock)
            {
                try
                {
                    string path = SettingsPath(root);
                    if (!File.Exists(path)) return settings;
                    JavaScriptSerializer ser = new JavaScriptSerializer();
                    ser.MaxJsonLength = 4 * 1024 * 1024;
                    Dictionary<string, object> dict = ser.DeserializeObject(File.ReadAllText(path, Encoding.UTF8)) as Dictionary<string, object>;
                    if (dict == null) return settings;
                    settings.AutoCheck = GetBoolValue(dict, "autoCheck", true);
                    string ignored = GetStringValue(dict, "ignoredVersion").Trim();
                    if (ignored.StartsWith("v", StringComparison.OrdinalIgnoreCase)) ignored = ignored.Substring(1);
                    settings.IgnoredVersion = IsValidVersion(ignored) ? ignored : "";
                    settings.LastCheckAt = GetStringValue(dict, "lastCheckAt").Trim();
                    object lastResultRaw;
                    dict.TryGetValue("lastResult", out lastResultRaw);
                    Dictionary<string, object> lastResultDict = lastResultRaw as Dictionary<string, object>;
                    if (lastResultDict != null)
                    {
                        string parseError;
                        UpdateInfo info = ParseManifest(ser.Serialize(lastResultDict), out parseError);
                        if (info != null && CompareVersions(info.Version, Program.ExpectedVersion) > 0) settings.LastResult = info;
                    }
                }
                catch { }
            }
            return settings;
        }

        internal static bool SaveSettings(string root, DesktopUpdateSettings settings, out string error)
        {
            error = "";
            try
            {
                lock (SettingsLock)
                {
                    string dir = UpdateDir(root);
                    Directory.CreateDirectory(dir);
                    Dictionary<string, object> dict = new Dictionary<string, object>();
                    dict["autoCheck"] = settings.AutoCheck;
                    dict["ignoredVersion"] = settings.IgnoredVersion ?? "";
                    dict["lastCheckAt"] = settings.LastCheckAt ?? "";
                    if (settings.LastResult != null)
                    {
                        Dictionary<string, object> info = new Dictionary<string, object>();
                        info["version"] = settings.LastResult.Version;
                        info["title"] = settings.LastResult.Title;
                        info["notes"] = settings.LastResult.Notes.ToArray();
                        info["url"] = settings.LastResult.Url;
                        info["sha256"] = settings.LastResult.Sha256;
                        info["pageUrl"] = settings.LastResult.PageUrl;
                        info["publishedAt"] = settings.LastResult.PublishedAt;
                        info["size"] = settings.LastResult.Size;
                        dict["lastResult"] = info;
                    }
                    string json = new JavaScriptSerializer().Serialize(dict);
                    string path = SettingsPath(root);
                    string tmp = path + ".tmp";
                    File.WriteAllText(tmp, json, new UTF8Encoding(false));
                    if (File.Exists(path)) File.Delete(path);
                    File.Move(tmp, path);
                }
                return true;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }
        }

        internal static bool SavePendingUpdate(string root, string version, string stageAppRoot, string zipPath, out string error)
        {
            error = "";
            try
            {
                string dir = UpdateDir(root);
                Directory.CreateDirectory(dir);
                Dictionary<string, object> dict = new Dictionary<string, object>();
                dict["version"] = version;
                dict["stage"] = stageAppRoot;
                dict["zip"] = zipPath;
                dict["createdAt"] = DateTime.Now.ToString("o");
                File.WriteAllText(PendingPath(root), new JavaScriptSerializer().Serialize(dict), new UTF8Encoding(false));
                return true;
            }
            catch (Exception ex)
            {
                error = "无法保存待安装更新记录：" + ex.Message;
                return false;
            }
        }

        private static bool IsUnderDirectory(string path, string dir)
        {
            try
            {
                string fullDir = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
                string fullPath = Path.GetFullPath(path);
                return fullPath.StartsWith(fullDir, StringComparison.OrdinalIgnoreCase);
            }
            catch { return false; }
        }

        internal static bool TryApplyPendingOnStartup(string root)
        {
            string pendingPath = PendingPath(root);
            if (!File.Exists(pendingPath)) return false;
            string updateDir = UpdateDir(root);
            try
            {
                Dictionary<string, object> dict = new JavaScriptSerializer().DeserializeObject(File.ReadAllText(pendingPath, Encoding.UTF8)) as Dictionary<string, object>;
                if (dict == null) { try { File.Delete(pendingPath); } catch { } return false; }
                string version = GetStringValue(dict, "version").Trim();
                if (version.StartsWith("v", StringComparison.OrdinalIgnoreCase)) version = version.Substring(1);
                string stage = GetStringValue(dict, "stage").Trim();
                string zip = GetStringValue(dict, "zip").Trim();
                bool valid = IsValidVersion(version)
                    && CompareVersions(version, Program.ExpectedVersion) > 0
                    && stage.Length > 0 && IsUnderDirectory(stage, updateDir)
                    && File.Exists(Path.Combine(stage, "runtime\\node.exe"))
                    && File.Exists(Path.Combine(stage, "live-coach\\server.mjs"))
                    && zip.Length > 0 && IsUnderDirectory(zip, updateDir) && File.Exists(zip);
                if (!valid)
                {
                    try { File.Delete(pendingPath); } catch { }
                    return false;
                }
                string error;
                bool launched = LaunchApply(root, stage, Process.GetCurrentProcess().Id, Application.ExecutablePath, zip, out error);
                if (!launched) return false;
                return true;
            }
            catch
            {
                try { File.Delete(pendingPath); } catch { }
                return false;
            }
        }

        internal static Dictionary<string, object> InfoPayload(UpdateInfo info)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["version"] = info.Version;
            d["latestVersion"] = info.Version;
            d["title"] = info.Title;
            d["notes"] = info.Notes.ToArray();
            d["size"] = info.Size;
            d["url"] = info.Url;
            d["pageUrl"] = info.PageUrl;
            d["publishedAt"] = info.PublishedAt;
            d["sha256"] = info.Sha256;
            d["fileName"] = "LOL-Coach-v" + info.Version + "-win-x64.zip";
            return d;
        }

        internal static void RunSelfTest(string[] args)
        {
            string outFile = args.Length >= 2 ? args[1] : "";
            string manifest = args.Length >= 3 ? args[2] : ManifestUrl();
            Dictionary<string, object> result = new Dictionary<string, object>();
            result["ok"] = false;
            result["manifestUrl"] = manifest;
            result["currentVersion"] = Program.ExpectedVersion;
            result["platform"] = "desktop";
            try
            {
                UpdateCheckOutcome outcome = Check(manifest);
                result["checkOk"] = outcome.Ok;
                result["hasUpdate"] = outcome.Ok && outcome.HasUpdate;
                result["online"] = true;
                if (!outcome.Ok)
                {
                    result["error"] = outcome.Error;
                    result["code"] = outcome.ErrorCode;
                }
                else
                {
                    UpdateInfo info = outcome.Info;
                    result["latestVersion"] = info.Version;
                    result["title"] = info.Title;
                    result["notes"] = info.Notes.ToArray();
                    result["size"] = info.Size;
                    result["url"] = info.Url;
                    result["pageUrl"] = info.PageUrl;
                    result["sha256"] = info.Sha256;
                    if (!outcome.HasUpdate)
                    {
                        result["ok"] = true;
                    }
                    else
                    {
                        string tmp = Path.Combine(Path.GetTempPath(), "LoLCoachUpdateSelfTest-" + Process.GetCurrentProcess().Id);
                        string zip = Path.Combine(tmp, "package.zip");
                        string downloadError = "";
                        Action<long, long> progress = delegate(long received, long total)
                        {
                            result["lastReceived"] = received;
                            result["lastTotal"] = total;
                        };
                        bool got = Download(info.Url, zip, info.Size, progress, out downloadError);
                        result["downloaded"] = got;
                        if (!got)
                        {
                            result["error"] = downloadError;
                        }
                        else
                        {
                            string actualHash = "";
                            string verifyError = "";
                            bool verified = VerifyFile(zip, info.Size, info.Sha256, out actualHash, out verifyError);
                            result["verified"] = verified;
                            result["actualSha256"] = actualHash;
                            if (!verified)
                            {
                                result["error"] = verifyError;
                            }
                            else
                            {
                                string extractError = "";
                                string stage = Path.Combine(tmp, "staging");
                                string appRoot = ExtractAndLocate(zip, stage, out extractError);
                                result["extracted"] = appRoot != null;
                                if (appRoot == null)
                                {
                                    result["error"] = extractError;
                                }
                                else
                                {
                                    result["packageRoot"] = Path.GetFileName(appRoot.TrimEnd('\\'));
                                    result["hasNode"] = File.Exists(Path.Combine(appRoot, "runtime\\node.exe"));
                                    result["hasServer"] = File.Exists(Path.Combine(appRoot, "live-coach\\server.mjs"));
                                    result["hasExe"] = File.Exists(Path.Combine(appRoot, "LoLCoach.exe"));
                                    result["ok"] = true;
                                }
                            }
                        }
                        try { if (Directory.Exists(tmp)) Directory.Delete(tmp, true); } catch { }
                    }
                }
            }
            catch (Exception ex)
            {
                result["ok"] = false;
                result["error"] = ex.Message;
            }
            try
            {
                if (!string.IsNullOrEmpty(outFile))
                {
                    string dir = Path.GetDirectoryName(outFile);
                    if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
                    File.WriteAllText(outFile, new JavaScriptSerializer().Serialize(result), new UTF8Encoding(false));
                }
            }
            catch { }
        }
    }

    internal static class NativeMethods
    {
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        internal static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

        [DllImport("user32.dll")]
        internal static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        internal static extern bool SetForegroundWindow(IntPtr hWnd);

        [StructLayout(LayoutKind.Sequential)]
        internal struct RECT
        {
            internal int Left;
            internal int Top;
            internal int Right;
            internal int Bottom;
        }

        [DllImport("user32.dll")]
        internal static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

        [DllImport("user32.dll")]
        internal static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll")]
        internal static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
        private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
        private static extern int GetWindowLong32(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
        private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongW")]
        private static extern int SetWindowLong32(IntPtr hWnd, int nIndex, int dwNewLong);

        internal const int GWL_EXSTYLE = -20;
        internal const int WS_EX_TRANSPARENT = 0x00000020;
        internal const uint SWP_NOSIZE = 0x0001;
        internal const uint SWP_NOMOVE = 0x0002;
        internal const uint SWP_NOZORDER = 0x0004;
        internal const uint SWP_NOACTIVATE = 0x0010;
        internal const uint SWP_FRAMECHANGED = 0x0020;

        internal static int GetWindowExStyle(IntPtr hWnd)
        {
            if (IntPtr.Size == 8) return unchecked((int)GetWindowLongPtr64(hWnd, GWL_EXSTYLE).ToInt64());
            return GetWindowLong32(hWnd, GWL_EXSTYLE);
        }

        internal static void SetWindowExStyle(IntPtr hWnd, int value)
        {
            if (IntPtr.Size == 8) SetWindowLongPtr64(hWnd, GWL_EXSTYLE, new IntPtr(value));
            else SetWindowLong32(hWnd, GWL_EXSTYLE, value);
        }

        [DllImport("user32.dll")]
        internal static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        internal static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        internal static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        internal const int WM_NCLBUTTONDOWN = 0x00A1;
        internal const int HTCAPTION = 2;
        internal const int HTLEFT = 10;
        internal const int HTRIGHT = 11;
        internal const int HTTOP = 12;
        internal const int HTTOPLEFT = 13;
        internal const int HTTOPRIGHT = 14;
        internal const int HTBOTTOM = 15;
        internal const int HTBOTTOMLEFT = 16;
        internal const int HTBOTTOMRIGHT = 17;

        [DllImport("user32.dll")]
        internal static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

        internal delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        internal static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        internal static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        internal static extern bool IsIconic(IntPtr hWnd);

        [DllImport("dwmapi.dll")]
        internal static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out RECT value, int size);

        /// <summary>找当前可见的 LeagueClientUx 窗口，返回其可见区域；找从未开的客户端窗口时返回 IntPtr.Zero。</summary>
        internal static IntPtr TryFindLeagueClient(out Rectangle bounds)
        {
            IntPtr best = IntPtr.Zero;
            Rectangle bestRect = Rectangle.Empty;
            long bestArea = 0;
            EnumWindows(delegate(IntPtr h, IntPtr l)
            {
                try
                {
                    if (!IsWindowVisible(h) || IsIconic(h)) return true;
                    uint pid; GetWindowThreadProcessId(h, out pid);
                    string processName;
                    try { processName = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); }
                    catch { return true; }
                    // 只认英雄联盟客户端主体，不认游戏战斗窗口/WeGame 窗口。
                    if (!processName.StartsWith("leagueclient")) return true;
                    RECT r = new RECT();
                    int hr = 1;
                    try { hr = DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))); }
                    catch { hr = 1; }
                    if (hr != 0 && !GetWindowRect(h, out r)) return true;
                    int w = r.Right - r.Left, hgt = r.Bottom - r.Top;
                    if (w < 700 || hgt < 500) return true;
                    long area = (long)w * hgt;
                    if (area > bestArea)
                    {
                        bestArea = area;
                        best = h;
                        bestRect = new Rectangle(r.Left, r.Top, w, hgt);
                    }
                }
                catch { }
                return true;
            }, IntPtr.Zero);
            bounds = bestRect;
            return best;
        }

        [StructLayout(LayoutKind.Sequential)]
        internal struct MARGINS
        {
            internal int Left;
            internal int Right;
            internal int Top;
            internal int Bottom;
        }

        [DllImport("dwmapi.dll")]
        internal static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref MARGINS margins);

        [DllImport("dwmapi.dll")]
        internal static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        [DllImport("dwmapi.dll")]
        internal static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref uint value, int size);

        private const int WCA_ACCENT_POLICY = 19;
        private const int ACCENT_ENABLE_ACRYLICBLURBEHIND = 4;
        private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWA_BORDER_COLOR = 34;
        private const int DWMWCP_ROUND = 2;
        private const int DWMWCP_DONOTROUND = 1;
        private const uint DWMWA_COLOR_NONE = 0xFFFFFFFE;

        [StructLayout(LayoutKind.Sequential)]
        private struct AccentPolicy
        {
            internal int AccentState;
            internal int AccentFlags;
            internal uint GradientColor;
            internal int AnimationId;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct WindowCompositionAttributeData
        {
            internal int Attribute;
            internal IntPtr Data;
            internal int SizeOfData;
        }

        [DllImport("user32.dll")]
        private static extern int SetWindowCompositionAttribute(IntPtr hwnd, ref WindowCompositionAttributeData data);

        private static bool SetAccent(IntPtr hwnd, int state, uint abgr)
        {
            try
            {
                AccentPolicy accent = new AccentPolicy { AccentState = state, GradientColor = abgr };
                int size = Marshal.SizeOf(typeof(AccentPolicy));
                IntPtr buffer = Marshal.AllocHGlobal(size);
                try
                {
                    Marshal.StructureToPtr(accent, buffer, false);
                    WindowCompositionAttributeData data = new WindowCompositionAttributeData
                    {
                        Attribute = WCA_ACCENT_POLICY,
                        Data = buffer,
                        SizeOfData = size
                    };
                    return SetWindowCompositionAttribute(hwnd, ref data) != 0;
                }
                finally
                {
                    Marshal.FreeHGlobal(buffer);
                }
            }
            catch (EntryPointNotFoundException) { return false; }
            catch { return false; }
        }

        /// <summary>桌面壳的毛玻璃窗口：整窗 DWM 透明帧 + 本机 Acrylic 亚克力模糊，页面再叠半透明底色。</summary>
        internal static string ApplyGlassBackdrop(Form form, uint tintAbgr)
        {
            try
            {
                form.BackColor = Color.Black;
                MARGINS margins = new MARGINS { Left = -1, Right = -1, Top = -1, Bottom = -1 };
                int hr = DwmExtendFrameIntoClientArea(form.Handle, ref margins);
                int dark = 0;
                DwmSetWindowAttribute(form.Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, 4);
                uint border = DWMWA_COLOR_NONE;
                DwmSetWindowAttribute(form.Handle, DWMWA_BORDER_COLOR, ref border, 4);
                int corner = DWMWCP_ROUND;
                DwmSetWindowAttribute(form.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref corner, 4);
                bool acrylic = SetAccent(form.Handle, ACCENT_ENABLE_ACRYLICBLURBEHIND, tintAbgr);
                return "acrylic=" + acrylic + "; hr=" + hr;
            }
            catch (Exception ex)
            {
                return "failed: " + ex.Message;
            }
        }

    }

    /// <summary>
    /// 启动动画专用的小透明置顶窗口：只在屏幕中央露出带 Alpha 的 logo 动画，
    /// 没有边框/底色/任务栏按钮，点击穿透且不抢焦点。主窗口在动画期间完全离屏。
    /// </summary>
    internal sealed class StartupSplashForm : Form
    {
        internal const int SplashWidth = 480;
        internal const int SplashHeight = 300;

        internal StartupSplashForm(Rectangle bounds)
        {
            Text = Program.AppTitle;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            MinimizeBox = false;
            MaximizeBox = false;
            ControlBox = false;
            Bounds = bounds;
            AutoScaleMode = AutoScaleMode.None;
            BackColor = Color.FromArgb(255, 0, 255);
            TransparencyKey = Color.FromArgb(255, 0, 255);
            DoubleBuffered = true;
            try { Font = new Font("Microsoft YaHei UI", 9F, FontStyle.Regular, GraphicsUnit.Point); } catch { }
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                // 点击穿透 + 不抢焦点 + 不在任务栏/Alt-Tab 出现 + 透明叠层。
                cp.ExStyle |= 0x00000020 | 0x00000080 | 0x08000000 | 0x00080000;
                return cp;
            }
        }
    }

    internal sealed class MainForm : Form
    {
        private readonly string _root;
        private readonly string _nodeExe;
        private readonly string _serverScript;
        private readonly string _workDir;
        private readonly string _dataDir;
        private readonly string _logFile;
        private readonly object _logLock = new object();

        private Label _loading;
        private WebView2 _splashView;
        private StartupSplashForm _splashForm;
        private WebView2 _webView;
        private System.Windows.Forms.Timer _splashFallbackTimer;
        private bool _loadingAnimationDone;
        private bool _mainPageReady;
        private bool _startupRevealed;
        private CoreWebView2Environment _env;
        private Process _server;
        private MiniHudForm _hud;
        private BpCoachForm _bp;
        private GameOverlayForm _overlay;
        private ShopOverlayForm _shop;
        private System.Windows.Forms.Timer _hotkeyTimer;
        private System.Windows.Forms.Timer _revealDelayTimer;
        private ShopHotkeyBinding[] _shopHotkeys = new ShopHotkeyBinding[] { new ShopHotkeyBinding(0x50, false, false, false, "[p]") };
        private bool _shopHotkeyWasDown;
        private string _shopHotkeySignature = "";
        private DateTime _shopHotkeyNextReadUtc = DateTime.MinValue;
        private bool _escWasDown;
        private bool _shopGameLinked;
        private bool _overlayDesired;
        private System.Windows.Forms.Timer _overlayDirectorTimer;
        private WebView2 _directorView;
        private bool _overlayDirectorTickRunning;
        private bool _directorOverlayEnabled = true;
        private bool _directorBpActive;
        private bool _directorBpUserClosed;
        private DateTime _directorBpInactiveSinceUtc = DateTime.MinValue;
        private int _directorStateFailCount;
        private const int DirectorBpCloseGraceMs = 3000;
        private const int DirectorTickIntervalMs = 750;
        private bool _hudBriefOpen = true;
        private bool _shopOpen;
        private bool _econVisible;
        private bool _mouseLeftWasDown;
        private bool _mouseRightWasDown;
        private string _gameConfigPath = "";
        private DateTime _gameConfigStamp = DateTime.MinValue;
        private float _gameConfigScale;
        private bool _gameConfigMirrored;
        private DateTime _gameConfigNextProbeUtc = DateTime.MinValue;
        private bool _lolOverlayOpen;
        private bool _closing;
        private bool _started;
        private bool _splashMode;
        private Rectangle _normalBounds = Rectangle.Empty;
        private NotifyIcon _tray;
        private ContextMenuStrip _trayMenu;
        private bool _exiting;
        private bool _trayHintShown;
        private bool _hudPreference = true;
        private bool _closeToTray = true;
        private string _themeMode = "light";
        private volatile bool _updateApplying;
        private readonly string _updateDir;
        private UpdateManager.DesktopUpdateSettings _updateSettings;
        private CancellationTokenSource _updateCts;
        private UpdateInfo _updateAvailable;
        private UpdateInfo _readyInfo;
        private string _readyAppRoot;
        private string _readyZipPath;
        private volatile bool _updateReady;
        private bool _updateLaterAck;
        private bool _autoCheckStarted;

        internal MainForm(string root)
        {
            _root = root;
            _nodeExe = Path.Combine(root, "runtime\\node.exe");
            _serverScript = Path.Combine(root, "live-coach\\server.mjs");
            _workDir = Path.Combine(root, "live-coach");
            _dataDir = Path.Combine(root, "live-coach-data", "desktop-webview2");
            _logFile = Path.Combine(root, "live-coach-data", "desktop.log");
            _updateDir = UpdateManager.UpdateDir(root);
            _updateSettings = UpdateManager.LoadSettings(root);
            _updateAvailable = _updateSettings.LastResult;

            SuspendLayout();
            AutoScaleMode = AutoScaleMode.Dpi;
            Text = Program.AppTitle;
            Icon = LoadAppIcon();
            StartPosition = FormStartPosition.CenterScreen;
            ShowInTaskbar = false;
            FormBorderStyle = FormBorderStyle.None;
            BackColor = Color.FromArgb(7, 7, 8);
            ForeColor = Color.FromArgb(238, 243, 251);
            MinimumSize = new Size(980, 660);

            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            Width = Math.Min(1400, Math.Max(1080, wa.Width - 80));
            Height = Math.Min(900, Math.Max(700, wa.Height - 80));

            _loading = new Label();
            _loading.Dock = DockStyle.Fill;
            _loading.TextAlign = ContentAlignment.MiddleCenter;
            _loading.BackColor = Color.FromArgb(7, 7, 8);
            _loading.ForeColor = Color.FromArgb(238, 243, 251);
            _loading.Font = new Font("Microsoft YaHei UI", 14F, FontStyle.Regular, GraphicsUnit.Point);
            _loading.Text = "";
            Controls.Add(_loading);
            _hotkeyTimer = new System.Windows.Forms.Timer();
            _hotkeyTimer.Interval = 50;
            _hotkeyTimer.Tick += OnHotkeyTick;
            ResumeLayout(true);
        }

        private static Icon LoadAppIcon()
        {
            try
            {
                Icon ico = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (ico != null) return ico;
            }
            catch { }
            return SystemIcons.Application;
        }

        protected override void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            if (_closing) return;
            _normalBounds = Bounds;
            _splashMode = true;
            try
            {
                // 动画期间主窗口完全不显示在屏幕上：登记原本的窗口位置后移到屏幕外，
                // 不占任务栏；动画由 StartupSplashForm 在屏幕中央的小透明窗播放。
                StartPosition = FormStartPosition.Manual;
                _loading.Visible = false;
                ShowInTaskbar = false;
                Location = new Point(-32000, -32000);
                Log("startup main window hidden " + _normalBounds.Width + "x" + _normalBounds.Height);
            }
            catch (Exception ex)
            {
                Log("startup main window hide failed: " + ex.Message);
            }
        }

        private Rectangle StartupSplashBounds()
        {
            Rectangle screen = Screen.PrimaryScreen != null ? Screen.PrimaryScreen.Bounds : Screen.FromControl(this).Bounds;
            try
            {
                if (!_normalBounds.IsEmpty) screen = Screen.FromRectangle(_normalBounds).Bounds;
            }
            catch { }
            int width = Math.Min(StartupSplashForm.SplashWidth, Math.Max(360, screen.Width - 80));
            int height = Math.Min(StartupSplashForm.SplashHeight, Math.Max(240, screen.Height - 80));
            return new Rectangle(
                screen.Left + (screen.Width - width) / 2,
                screen.Top + (screen.Height - height) / 2,
                width,
                height);
        }

        protected override async void OnShown(EventArgs e)
        {
            base.OnShown(e);
            if (_started || _closing) return;
            _started = true;
            EnsureTray();
            EnableGlassBackdrop();
            UpdateMaximizedBounds();
            RefreshShopHotkeys(true);
            if (_hotkeyTimer != null) _hotkeyTimer.Start();
            StartAutoUpdateCheck();
            await InitializeUiAsync();
        }

        private void EnableGlassBackdrop()
        {
            if (_splashMode)
            {
                Log("window hidden during startup animation");
                return;
            }
            // ABGR：alpha=0xE6，R=0xF2，G=0xED，B=0xE2（贴合 Hextech 浅色·羊皮纸毛玻璃）。页面层再叠 rgba(242,237,226,.9)。
            Log("window " + NativeMethods.ApplyGlassBackdrop(this, 0xE6EDF6FA));
        }

        private void ApplyThemeTint(string mode)
        {
            _themeMode = mode == "dark" ? "dark" : "light";
            if (_splashMode)
            {
                Log("theme tint=" + _themeMode + " deferred");
                return;
            }
                // 浅色：暖白 tint 0xE6EDF6FA；深色：玄黑底 tint 0xE6080707（ABGR）。页面层再叠 rgba(7,7,8,.90) 或 rgba(250,246,237,.92)。
                uint tint = _themeMode == "dark" ? 0xE6080707 : 0xE6EDF6FA;
            try { Log("window " + NativeMethods.ApplyGlassBackdrop(this, tint)); } catch { }
            Log("theme tint=" + _themeMode);
        }

        private void ExitSplashMode()
        {
            if (!_splashMode) return;
            _splashMode = false;
            try { if (_splashFallbackTimer != null) _splashFallbackTimer.Stop(); } catch { }
            try
            {
                if (_splashForm != null)
                {
                    _splashForm.Hide();
                    _splashForm.Close();
                    _splashForm.Dispose();
                    _splashForm = null;
                }
            }
            catch (Exception ex)
            {
                Log("startup splash close failed: " + ex.Message);
                _splashForm = null;
            }
            try
            {
                if (!_normalBounds.IsEmpty) Bounds = _normalBounds;
            }
            catch { }
            try { ShowInTaskbar = true; } catch { }
            UpdateMaximizedBounds();
            ApplyThemeTint(_themeMode);
            try { Activate(); } catch { }
            Log("startup window restored " + Bounds.Width + "x" + Bounds.Height);
        }

        private void EnsureTray()
        {
            if (_tray != null) return;
            try
            {
                _trayMenu = new ContextMenuStrip();
                _trayMenu.Items.Add("显示 LOL Coach", null, delegate { ShowMainWindow(); });
                _trayMenu.Items.Add("退出 LOL Coach", null, delegate { ExitApplication(); });
                _tray = new NotifyIcon();
                _tray.Icon = Icon != null ? Icon : LoadAppIcon();
                _tray.Text = "LOL Coach · 仍在运行";
                _tray.ContextMenuStrip = _trayMenu;
                _tray.DoubleClick += delegate { ShowMainWindow(); };
                _tray.Visible = true;
            }
            catch (Exception ex)
            {
                Log("tray init failed: " + ex.Message);
            }
        }

        private void HideToTray()
        {
            EnsureTray();
            ShowInTaskbar = false;
            Hide();
            if (!_trayHintShown && _tray != null)
            {
                _trayHintShown = true;
                try { _tray.ShowBalloonTip(3000, "LOL Coach 仍在运行", "已收起到系统托盘，对局提醒与悬浮层继续工作。双击托盘图标可重新打开，右键选择「退出 LOL Coach」。", ToolTipIcon.Info); } catch { }
            }
            Log("main window hidden to tray");
        }

        private void ShowMainWindow()
        {
            try
            {
                ShowInTaskbar = true;
                if (!Visible) Show();
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                Activate();
                BringToFront();
                try { if (_webView != null) _webView.Focus(); } catch { }
                Log("main window shown from tray");
            }
            catch (Exception ex)
            {
                Log("show main window failed: " + ex.Message);
            }
        }

        private void ExitApplication()
        {
            _exiting = true;
            Log("exit requested from tray");
            try { Close(); } catch { try { Application.Exit(); } catch { } }
        }

        private void ApplyHudPreference(bool enabled)
        {
            _hudPreference = enabled;
            if (enabled && _overlayDesired)
            {
                _hudBriefOpen = true;
                PushOverlayState();
                SendHudState(true, null, true);
            }
            else
            {
                _hudBriefOpen = false;
                if (_overlay != null && !_overlay.IsDisposed) PushOverlayState();
                SendHudState(false, null, true);
            }
            Log("hud preference=" + (enabled ? "on" : "off"));
        }

        private async Task InitializeUiAsync()
        {
            try
            {
                Log("desktop start; root=" + _root + "; exe=" + Application.ExecutablePath);
                Directory.CreateDirectory(_dataDir);

                if (_env == null)
                {
                    string extraArgs = Environment.GetEnvironmentVariable("LOLCOACH_WEBVIEW_EXTRA_ARGS");
                    // 防止主窗最小化/收进托盘/被游戏遮挡时 Chromium 节流定时器；浮层与状态同步依赖稳定执行。
                    string chromiumArgs = "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";
                    if (!string.IsNullOrEmpty(extraArgs)) chromiumArgs += " " + extraArgs.Trim();
                    CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions(chromiumArgs, null, null, false, null);
                    _env = await CoreWebView2Environment.CreateAsync(null, _dataDir, options);
                }
                if (_closing) return;

                await ShowStartupAnimationAsync();
                if (_closing) return;

                Task serverTask = EnsureServerAsync();
                await CreateMainWebViewAsync();
                if (_closing) return;
                await serverTask;
                if (_closing) return;
                await StartOverlayDirectorAsync();
                if (_closing) return;

                _webView.Source = new Uri(Program.BaseUrl);
            }
            catch (Exception ex)
            {
                Log("init failed: " + ex);
                if (_closing || IsDisposed) return;
                ShowStartupFailure("启动失败：\n" + ex.Message + "\n\n可查看日志：" + _logFile, ex.Message);
            }
        }

        private async Task ShowStartupAnimationAsync()
        {
            _splashFallbackTimer = new System.Windows.Forms.Timer();
            _splashFallbackTimer.Interval = 9000;
            _splashFallbackTimer.Tick += OnSplashFallbackTick;

            _splashView = new WebView2();
            _splashView.Dock = DockStyle.Fill;
            _splashView.DefaultBackgroundColor = Color.Transparent;
            _splashView.Visible = false;
            _splashForm = new StartupSplashForm(StartupSplashBounds());
            _splashForm.Controls.Add(_splashView);
            _splashForm.Show();

            await _splashView.EnsureCoreWebView2Async(_env);
            if (_closing) return;

            CoreWebView2Settings settings = _splashView.CoreWebView2.Settings;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDevToolsEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;
            _splashView.CoreWebView2.NavigationStarting += OnSplashNavigationStarting;
            _splashView.CoreWebView2.NavigationCompleted += OnSplashNavigationCompleted;
            _splashView.CoreWebView2.NewWindowRequested += OnSplashNewWindowRequested;
            _splashView.CoreWebView2.WebMessageReceived += OnSplashWebMessageReceived;

            string loadingDir = Path.Combine(_workDir, "public", "loading");
            if (!File.Exists(Path.Combine(loadingDir, "loading.html")))
            {
                Log("startup animation missing; fallback to plain loading background");
                try { if (_splashForm != null) _splashForm.Hide(); } catch { }
                _loadingAnimationDone = true;
                _loading.Text = "正在打开 LOL Coach 界面…";
                return;
            }

            _splashView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                "lolcoach-loading.local", loadingDir, CoreWebView2HostResourceAccessKind.Allow);

            _splashView.Visible = true;
            _splashView.BringToFront();
            _loading.Visible = false;
            _splashFallbackTimer.Start();
            _splashView.Source = new Uri("https://lolcoach-loading.local/loading.html");
            Log("startup animation loading");
        }

        private async Task CreateMainWebViewAsync()
        {
            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.Transparent;
            _webView.Visible = false;
            Controls.Add(_webView);
            _webView.SendToBack();

            await _webView.EnsureCoreWebView2Async(_env);
            if (_closing) return;

            ConfigureCore();
            try
            {
                await _webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                    "(function(){function g(){try{document.documentElement.classList.add('glass-window');}catch(e){}}if(document.documentElement)g();else document.addEventListener('DOMContentLoaded',g,{once:true});})();");
            }
            catch { }
            _webView.CoreWebView2.NavigationStarting += OnNavigationStarting;
            _webView.CoreWebView2.NavigationCompleted += OnNavigationCompleted;
            _webView.CoreWebView2.NewWindowRequested += OnNewWindowRequested;
            _webView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;
        }

        private void ShowStartupFailure(string labelText, string message)
        {
            ShowPlainLoadingWindow(labelText);
            if (_closing || IsDisposed) return;
            MessageBox.Show(
                this,
                "LOL Coach 启动失败：\n\n" + message + "\n\n可查看日志：\n" + _logFile,
                Program.AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }

        private void ShowPlainLoadingWindow(string labelText)
        {
            try { if (_splashFallbackTimer != null) _splashFallbackTimer.Stop(); } catch { }
            try { if (_splashView != null && !_splashView.IsDisposed) _splashView.Visible = false; } catch { }
            if (_closing || IsDisposed) return;
            // 动画不可用时关闭小启动窗并把主窗口移回屏幕，用文字说明当前阶段。
            if (_splashMode) ExitSplashMode();
            _loading.Text = labelText;
            _loading.Visible = true;
            _loading.BringToFront();
        }

        private static bool IsLoadingUri(string uri)
        {
            if (string.IsNullOrEmpty(uri)) return false;
            if (uri.Equals("about:blank", StringComparison.OrdinalIgnoreCase)) return true;
            Uri u;
            if (!Uri.TryCreate(uri, UriKind.Absolute, out u)) return false;
            return u.Scheme == "https" && u.Host == "lolcoach-loading.local";
        }

        private void OnSplashNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (!IsLoadingUri(e.Uri)) e.Cancel = true;
        }

        private void OnSplashNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (e.IsSuccess)
            {
                Log("startup animation page ready");
                return;
            }
            Log("startup animation navigation failed: " + e.WebErrorStatus);
            try { if (_splashView != null) _splashView.Visible = false; } catch { }
            MarkLoadingAnimationDone();
            if (!_mainPageReady && !_closing && !IsDisposed)
            {
                ShowPlainLoadingWindow("正在打开 LOL Coach 界面…");
            }
        }

        private void OnSplashNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
        }

        private void OnSplashWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string message = null;
            try { message = e.TryGetWebMessageAsString(); } catch { }
            if (message == "loading-animation-done") MarkLoadingAnimationDone();
        }

        private void OnSplashFallbackTick(object sender, EventArgs e)
        {
            try { if (_splashFallbackTimer != null) _splashFallbackTimer.Stop(); } catch { }
            if (_loadingAnimationDone) return;
            Log("startup animation fallback timeout");
            MarkLoadingAnimationDone();
        }

        private void MarkLoadingAnimationDone()
        {
            if (_loadingAnimationDone) return;
            _loadingAnimationDone = true;
            try { if (_splashFallbackTimer != null) _splashFallbackTimer.Stop(); } catch { }
            Log("startup animation finished");
            MaybeRevealMain();
        }

        private void MaybeRevealMain()
        {
            if (_startupRevealed || _closing || IsDisposed) return;
            if (!_mainPageReady || !_loadingAnimationDone) return;
            if (_webView == null) return;
            _startupRevealed = true;
            try { if (_splashFallbackTimer != null) _splashFallbackTimer.Stop(); } catch { }
            // 动画窗固定在屏幕中央显示；主窗口仍在屏幕外。等动画停在最后一帧 500ms 后，
            // 再关闭动画窗并把主窗口移回屏幕，避免提前露出主窗口或过渡闪帧。
            try
            {
                if (_revealDelayTimer == null)
                {
                    _revealDelayTimer = new System.Windows.Forms.Timer();
                    _revealDelayTimer.Interval = 500;
                    _revealDelayTimer.Tick += OnRevealDelayTick;
                }
                _revealDelayTimer.Start();
            }
            catch
            {
                CompleteReveal();
            }
        }

        private void OnRevealDelayTick(object sender, EventArgs e)
        {
            try { if (_revealDelayTimer != null) _revealDelayTimer.Stop(); } catch { }
            CompleteReveal();
        }

        private void CompleteReveal()
        {
            if (_closing || IsDisposed) return;
            WebView2 splash = _splashView;
            _splashView = null;
            if (splash != null)
            {
                try { if (!splash.IsDisposed) splash.Visible = false; } catch { }
                try
                {
                    if (splash.CoreWebView2 != null)
                    {
                        splash.CoreWebView2.NavigationStarting -= OnSplashNavigationStarting;
                        splash.CoreWebView2.NavigationCompleted -= OnSplashNavigationCompleted;
                        splash.CoreWebView2.NewWindowRequested -= OnSplashNewWindowRequested;
                        splash.CoreWebView2.WebMessageReceived -= OnSplashWebMessageReceived;
                    }
                }
                catch { }
            }
            if (_webView != null && !_webView.IsDisposed)
            {
                _webView.Visible = true;
                _webView.BringToFront();
            }
            _loading.Visible = false;
            ExitSplashMode();
            if (_webView != null && !_webView.IsDisposed) _webView.Focus();
            try { Activate(); } catch { }
            Log("startup main page revealed");
            if (splash == null) return;
            try
            {
                BeginInvoke(new Action(delegate
                {
                    try { splash.Dispose(); } catch { }
                }));
            }
            catch
            {
                try { splash.Dispose(); } catch { }
            }
        }

        private void ShowMainLoadFailure()
        {
            ShowPlainLoadingWindow("页面加载失败。\n\n请关闭后重新打开 LOL Coach；如果仍失败，可查看日志：" + _logFile);
        }

        private void ConfigureCore()
        {
            CoreWebView2Settings settings = _webView.CoreWebView2.Settings;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDevToolsEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = true;
        }

        internal static bool IsLocalUri(string uri)
        {
            if (string.IsNullOrEmpty(uri)) return false;
            if (uri.Equals("about:blank", StringComparison.OrdinalIgnoreCase)) return true;
            Uri u;
            if (!Uri.TryCreate(uri, UriKind.Absolute, out u)) return false;
            return u.Scheme == "http" && u.Host == "127.0.0.1" && u.Port == 8768;
        }

        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (!IsLocalUri(e.Uri)) e.Cancel = true;
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (e.IsSuccess)
            {
                try { _webView.CoreWebView2.ExecuteScriptAsync("try{document.documentElement.classList.add('glass-window');}catch(e){}"); } catch { }
                _mainPageReady = true;
                Log("main page loaded");
                MaybeRevealMain();
            }
            else
            {
                Log("navigation failed: " + e.WebErrorStatus);
                ShowMainLoadFailure();
            }
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            try
            {
                Uri u;
                if (Uri.TryCreate(e.Uri, UriKind.Absolute, out u) &&
                    (u.Scheme == "http" || u.Scheme == "https"))
                {
                    Process.Start(new ProcessStartInfo(e.Uri) { UseShellExecute = true });
                }
            }
            catch { }
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string message = null;
            try { message = e.TryGetWebMessageAsString(); } catch { }
            if (string.IsNullOrEmpty(message)) return;

            if (message.StartsWith("hud-preference:", StringComparison.Ordinal))
            {
                ApplyHudPreference(message.EndsWith(":1") || message.EndsWith(":on"));
                return;
            }
            if (message.StartsWith("tray-preference:", StringComparison.Ordinal))
            {
                _closeToTray = !message.EndsWith(":0");
                Log("tray preference=" + (_closeToTray ? "on" : "off"));
                return;
            }
            if (message.StartsWith("theme-tint:", StringComparison.Ordinal))
            {
                ApplyThemeTint(message.Substring("theme-tint:".Length));
                return;
            }
            if (message.StartsWith("window-resize:", StringComparison.Ordinal))
            {
                BeginWindowResize(message.Substring("window-resize:".Length));
                return;
            }
            switch (message)
            {
                case "window-drag":
                    BeginWindowDrag();
                    break;
                case "window-minimize":
                    WindowState = FormWindowState.Minimized;
                    break;
                case "window-maximize-toggle":
                    ToggleMaximize();
                    break;
                case "window-close":
                    Close();
                    break;
                case "window-state-query":
                    SendWindowState();
                    break;
                case "toggle-hud":
                    ToggleHud();
                    break;
                case "close-hud":
                    CloseHud();
                    break;
                case "bp-window-show":
                    OpenBp();
                    break;
                case "bp-window-close":
                    CloseBp();
                    break;
                case "desktop-ready":
                    SendHudState(_hudBriefOpen, null, true);
                    SendShopState();
                    SendUpdateState();
                    break;
                case "overlay-show":
                    ShowOverlay();
                    break;
                case "overlay-hide":
                    HideOverlay();
                    break;
                case "toggle-shop":
                    _shopGameLinked = false;
                    ToggleShop();
                    break;
                case "toggle-lol-overlay":
                    ToggleLolOverlay();
                    break;
                case "lol-overlay-query":
                    SendLolOverlayState();
                    break;
                case "minimize-game-window":
                    MinimizeGameWindow();
                    break;
                case "update-check":
                    RunUpdateCheck();
                    break;
                case "update-install":
                    RunUpdateInstall();
                    break;
                case "update-cancel":
                    RunUpdateCancel();
                    break;
                case "update-ignore":
                    IgnoreUpdateVersion(null);
                    break;
                case "update-query":
                    SendUpdateState();
                    break;
                case "update-restart":
                    RunUpdateRestart();
                    break;
                case "update-later":
                    RunUpdateLater();
                    break;
            }
            if (message.StartsWith("update-auto-check:", StringComparison.Ordinal))
            {
                SetAutoUpdateCheck(message.EndsWith(":1") || message.EndsWith(":on"));
                return;
            }
        }

        private void UpdateMaximizedBounds()
        {
            if (!IsHandleCreated || IsDisposed || WindowState != FormWindowState.Normal) return;
            try
            {
                Rectangle wa = Screen.FromHandle(Handle).WorkingArea;
                if (MaximizedBounds != wa) MaximizedBounds = wa;
            }
            catch { }
        }

        private void SendWindowState()
        {
            try
            {
                if (_closing || _webView == null || _webView.CoreWebView2 == null) return;
                if (WindowState == FormWindowState.Minimized) return;
                _webView.CoreWebView2.PostWebMessageAsString(
                    "window-state:" + (WindowState == FormWindowState.Maximized ? "maximized" : "normal"));
            }
            catch { }
        }

        private void BeginWindowDrag()
        {
            try
            {
                if (!IsHandleCreated || WindowState == FormWindowState.Maximized) return;
                NativeMethods.ReleaseCapture();
                NativeMethods.SendMessage(Handle, NativeMethods.WM_NCLBUTTONDOWN, (IntPtr)NativeMethods.HTCAPTION, IntPtr.Zero);
            }
            catch { }
        }

        private void BeginWindowResize(string edge)
        {
            try
            {
                if (!IsHandleCreated || WindowState == FormWindowState.Maximized) return;
                int hit;
                switch ((edge ?? "").Trim().ToLowerInvariant())
                {
                    case "top": hit = NativeMethods.HTTOP; break;
                    case "bottom": hit = NativeMethods.HTBOTTOM; break;
                    case "left": hit = NativeMethods.HTLEFT; break;
                    case "right": hit = NativeMethods.HTRIGHT; break;
                    case "top-left": hit = NativeMethods.HTTOPLEFT; break;
                    case "top-right": hit = NativeMethods.HTTOPRIGHT; break;
                    case "bottom-left": hit = NativeMethods.HTBOTTOMLEFT; break;
                    case "bottom-right": hit = NativeMethods.HTBOTTOMRIGHT; break;
                    default: return;
                }
                NativeMethods.ReleaseCapture();
                NativeMethods.SendMessage(Handle, NativeMethods.WM_NCLBUTTONDOWN, (IntPtr)hit, IntPtr.Zero);
            }
            catch { }
        }

        private void ToggleMaximize()
        {
            try
            {
                if (WindowState == FormWindowState.Maximized)
                {
                    WindowState = FormWindowState.Normal;
                }
                else
                {
                    UpdateMaximizedBounds();
                    WindowState = FormWindowState.Maximized;
                }
                SendWindowState();
            }
            catch { }
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            UpdateMaximizedBounds();
            SendWindowState();
        }

        protected override void OnLocationChanged(EventArgs e)
        {
            base.OnLocationChanged(e);
            UpdateMaximizedBounds();
        }

        private async Task EnsureServerAsync()
        {
            string health = await Task.Run(() => GetServerHealth());
            if (!string.IsNullOrEmpty(health) &&
                health.IndexOf("\"app\":\"live-coach\"", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                if (health.IndexOf("\"version\":\"" + Program.ExpectedVersion + "\"", StringComparison.OrdinalIgnoreCase) < 0)
                {
                    throw new InvalidOperationException(
                        "本机 8768 端口上运行着旧版 LOL Coach。\n请先关闭旧的网页/服务窗口，再重新打开桌面版。");
                }
                Log("reusing healthy server");
                return;
            }

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = _nodeExe;
            psi.Arguments = "\"" + _serverScript + "\" --no-open";
            psi.WorkingDirectory = _workDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardInput = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            psi.EnvironmentVariables["LIVE_COACH_DESKTOP"] = "1";

            Process p = new Process();
            p.StartInfo = psi;
            p.OutputDataReceived += delegate(object s, DataReceivedEventArgs ev)
            {
                if (ev.Data != null) Log("server " + ev.Data);
            };
            p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs ev)
            {
                if (ev.Data != null) Log("server err " + ev.Data);
            };
            if (!p.Start())
                throw new InvalidOperationException("无法启动本机 Node 服务。");
            _server = p;
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            Log("spawned server pid=" + p.Id);

            bool ready = await WaitForHealthAsync(20000);
            if (!ready)
            {
                int exitCode = -1;
                try { if (p.HasExited) exitCode = p.ExitCode; } catch { }
                if (p.HasExited)
                {
                    throw new InvalidOperationException(
                        "本机教练服务启动后立即退出（退出码 " + exitCode + "）。\n8768 端口可能被其他程序占用，请检查后再试。");
                }
                throw new InvalidOperationException("等待本机教练服务启动超时。\n请检查 8768 端口是否被其他程序占用。");
            }
            Log("server healthy");
        }

        private async Task<bool> WaitForHealthAsync(int timeoutMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                if (_closing) return false;
                if (_server != null && _server.HasExited) return false;
                bool ok = await Task.Run(() => IsServerHealthy());
                if (ok) return true;
                await Task.Delay(250);
            }
            return false;
        }

        private static string GetServerHealth()
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:8768/api/health");
                req.Method = "GET";
                req.Timeout = 1000;
                req.ReadWriteTimeout = 1000;
                req.Proxy = null;
                req.KeepAlive = false;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    if (resp.StatusCode != HttpStatusCode.OK) return null;
                    return sr.ReadToEnd();
                }
            }
            catch
            {
                return null;
            }
        }

        private static bool IsServerHealthy()
        {
            string body = GetServerHealth();
            return !string.IsNullOrEmpty(body) &&
                   body.IndexOf("\"app\":\"live-coach\"", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private void ToggleHud()
        {
            if (_hudBriefOpen) CloseHud();
            else OpenHud();
        }

        private void OpenHud()
        {
            if (_env == null || _closing) return;
            if (!_overlayDesired)
            {
                SendHudState(false, "局内 HUD 现在都在透明浮层上；请先开启「局内悬浮」。", false);
                return;
            }
            _hudBriefOpen = true;
            PushOverlayState();
            SendHudState(true, null, false);
            Log("hud brief shown in overlay");
        }

        private void CloseHud()
        {
            _hudBriefOpen = false;
            PushOverlayState();
            SendHudState(false, null, false);
            Log("hud brief hidden in overlay");
        }

        private void OnHudClosed(object sender, FormClosedEventArgs e)
        {
            if (ReferenceEquals(_hud, sender))
            {
                _hud = null;
                SendHudState(false, null, false);
            }
        }

        private void OpenBp()
        {
            if (_env == null || _closing) return;
            if (_bp != null && !_bp.IsDisposed)
            {
                try
                {
                    if (_bp.WindowState == FormWindowState.Minimized) _bp.WindowState = FormWindowState.Normal;
                    _bp.Show();
                    _bp.Activate();
                    _bp.BringToFront();
                }
                catch { }
                return;
            }
            try
            {
                BpCoachForm b = new BpCoachForm(_env, Program.BpUrl);
                b.FormClosed += OnBpClosed;
                _bp = b;
                b.Show();
                Log("bp window shown");
            }
            catch (Exception ex)
            {
                _bp = null;
                Log("open bp window failed: " + ex);
            }
        }

        private void CloseBp()
        {
            BpCoachForm b = _bp;
            _bp = null;
            if (b != null)
            {
                b.FormClosed -= OnBpClosed;
                try { b.Close(); } catch { }
                try { b.Dispose(); } catch { }
            }
            Log("bp window closed");
        }

        private void OnBpClosed(object sender, FormClosedEventArgs e)
        {
            if (ReferenceEquals(_bp, sender))
            {
                _bp = null;
                if (_directorBpActive) _directorBpUserClosed = true;
                Log("bp window closed by user");
            }
        }

        /// <summary>
        /// 桌面宿主接管「局内悬浮层 + BP 浮窗」的自动开关：
        /// 由 WinForms 计时器（不受 Chromium 后台节流影响）直接轮询 /api/state，
        /// 不再依赖主窗口是否在前台、当前停留在哪一页或主页面 app.mjs 是否在跑。
        /// </summary>
        private async Task StartOverlayDirectorAsync()
        {
            if (_env == null || _closing) return;
            try
            {
                _directorView = new WebView2();
                _directorView.Width = 2;
                _directorView.Height = 2;
                _directorView.Location = new Point(-20, -20);
                _directorView.Margin = new Padding(0);
                _directorView.DefaultBackgroundColor = Color.Transparent;
                _directorView.TabStop = false;
                Controls.Add(_directorView);
                await _directorView.EnsureCoreWebView2Async(_env);
                if (_closing || IsDisposed) return;
                _directorView.CoreWebView2.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs ev)
                {
                    if (!IsLocalUri(ev.Uri)) ev.Cancel = true;
                };
                _directorView.CoreWebView2.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs ev)
                {
                    ev.Handled = true;
                };
                _directorView.CoreWebView2.Navigate(Program.BaseUrl + "overlay-director.html");

                // 启动先同步一次「局内悬浮」开关偏好，避免首次 tick 误判。
                string prefRaw = await ReadDirectorOverlayPrefAsync();
                ApplyDirectorOverlayPref(prefRaw);
            }
            catch (Exception ex)
            {
                Log("overlay director init failed: " + ex.Message);
            }

            if (_closing || IsDisposed) return;
            if (_overlayDirectorTimer == null)
            {
                _overlayDirectorTimer = new System.Windows.Forms.Timer();
                _overlayDirectorTimer.Interval = DirectorTickIntervalMs;
                _overlayDirectorTimer.Tick += OnOverlayDirectorTick;
            }
            _overlayDirectorTimer.Start();
            Log("overlay director started");
            // 立即跑一次，避免等首个 750ms 间隔。
            OnOverlayDirectorTick(this, EventArgs.Empty);
        }

        private async void OnOverlayDirectorTick(object sender, EventArgs e)
        {
            if (_closing || IsDisposed || _overlayDirectorTickRunning) return;
            _overlayDirectorTickRunning = true;
            try
            {
                Task<string> prefTask = ReadDirectorOverlayPrefAsync();
                string json = await FetchDirectorStateAsync();
                string prefRaw = await prefTask;
                if (_closing || IsDisposed) return;
                ApplyDirectorOverlayPref(prefRaw);
                if (string.IsNullOrEmpty(json))
                {
                    _directorStateFailCount++;
                    if (_directorStateFailCount % 20 == 1) Log("overlay director: state fetch failed");
                    return;
                }
                _directorStateFailCount = 0;
                ApplyDirectorState(json);
            }
            catch (Exception ex)
            {
                Log("overlay director tick failed: " + ex.Message);
            }
            finally
            {
                _overlayDirectorTickRunning = false;
            }
        }

        private static Task<string> FetchDirectorStateAsync()
        {
            return Task.Run(delegate
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(Program.BaseUrl + "api/state");
                    req.Method = "GET";
                    req.Proxy = null;
                    req.KeepAlive = false;
                    req.Timeout = 2500;
                    req.ReadWriteTimeout = 2500;
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    using (Stream stream = resp.GetResponseStream())
                    {
                        if (stream == null) return null;
                        using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
                            return reader.ReadToEnd();
                    }
                }
                catch
                {
                    return null;
                }
            });
        }

        private async Task<string> ReadDirectorOverlayPrefAsync()
        {
            try
            {
                if (_directorView == null || _directorView.IsDisposed || _directorView.CoreWebView2 == null) return null;
                Task<string> exec = _directorView.CoreWebView2.ExecuteScriptAsync("(function(){try{return window.localStorage.getItem('live-coach-overlay-v1')==='0'?'0':'1';}catch(e){return null;}})()");
                Task finished = await Task.WhenAny(exec, Task.Delay(500));
                if (!ReferenceEquals(finished, exec) || exec.Status != TaskStatus.RanToCompletion) return null;
                string raw = await exec;
                if (string.IsNullOrEmpty(raw)) return null;
                return new JavaScriptSerializer().Deserialize<string>(raw);
            }
            catch
            {
                return null;
            }
        }

        private void ApplyDirectorOverlayPref(string value)
        {
            // 与 settings-core.js getOverlayEnabled() 一致：只有 '0' 表示关闭；null 表示本次读取失败，保持原值。
            if (value != "0" && value != "1") return;
            _directorOverlayEnabled = value == "1";
        }

        private void ApplyDirectorState(string json)
        {
            Dictionary<string, object> state;
            try
            {
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                serializer.MaxJsonLength = 32 * 1024 * 1024;
                state = serializer.Deserialize<Dictionary<string, object>>(json);
            }
            catch
            {
                return;
            }
            if (state == null) return;

            string mode = state.ContainsKey("mode") && state["mode"] != null ? state["mode"].ToString() : "";
            string status = state.ContainsKey("status") && state["status"] != null ? state["status"].ToString() : "";
            bool hasSnapshot = state.ContainsKey("snapshot") && state["snapshot"] != null;
            bool bpActive = false;
            object bpObj;
            if (state.TryGetValue("bp", out bpObj) && bpObj is IDictionary)
            {
                IDictionary bp = (IDictionary)bpObj;
                object activeObj = bp.Contains("active") ? bp["active"] : null;
                if (activeObj is bool) bpActive = (bool)activeObj;
            }

            // 局内透明悬浮层：与 app.mjs overlayShouldShow() 保持同一判定。
            bool overlayShouldShow = hasSnapshot && (status == "connected" || (mode == "demo" && status == "demo"));
            bool wantOverlay = _directorOverlayEnabled && overlayShouldShow;
            if (wantOverlay)
            {
                if (!_overlayDesired)
                {
                    ShowOverlay();
                    Log("overlay director: overlay shown");
                }
                else if ((_overlay == null || _overlay.IsDisposed) && !_lolOverlayOpen)
                {
                    ShowOverlay();
                    Log("overlay director: overlay recreated");
                }
            }
            else if (_overlayDesired)
            {
                HideOverlay();
                Log("overlay director: overlay hidden");
            }

            // BP 浮窗：进入选人即开，离开选人超过 3 秒宽限再关；用户在选人中途手动关窗不强行重开。
            bool bpNow = mode == "auto" && bpActive;
            if (bpNow)
            {
                if (!_directorBpActive)
                {
                    _directorBpActive = true;
                    Log("overlay director: bp active");
                }
                _directorBpInactiveSinceUtc = DateTime.MinValue;
                if (!_directorBpUserClosed && (_bp == null || _bp.IsDisposed))
                {
                    OpenBp();
                }
            }
            else if (_directorBpActive)
            {
                if (_directorBpInactiveSinceUtc == DateTime.MinValue)
                    _directorBpInactiveSinceUtc = DateTime.UtcNow;
                else if ((DateTime.UtcNow - _directorBpInactiveSinceUtc).TotalMilliseconds >= DirectorBpCloseGraceMs)
                {
                    _directorBpActive = false;
                    _directorBpInactiveSinceUtc = DateTime.MinValue;
                    _directorBpUserClosed = false;
                    Log("overlay director: bp inactive, closing bp window");
                    if (_bp != null && !_bp.IsDisposed) CloseBp();
                }
            }
        }

        private void SendHudState(bool open, string message, bool silent)
        {
            if (_webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                string payload = "{\"type\":\"hud-state\",\"open\":" + (open ? "true" : "false") +
                                 ",\"silent\":" + (silent ? "true" : "false");
                if (!string.IsNullOrEmpty(message))
                    payload += ",\"message\":\"" + EscapeJson(message) + "\"";
                payload += "}";
                _webView.CoreWebView2.PostWebMessageAsJson(payload);
            }
            catch (Exception ex)
            {
                Log("post hud state failed: " + ex.Message);
            }
        }

        private void PushOverlayState()
        {
            if (_overlay != null && !_overlay.IsDisposed)
            {
                try
                {
                    _overlay.PostState(_hudBriefOpen, _shopOpen, _econVisible, _lolOverlayOpen);
                    // 计分板中轴经济徽章的几何依赖 game.cfg 的 HUD.GlobalScale / MirroredScoreboard；
                    // 每次推状态（就绪、按住/松开 Tab、设置变化）都带上当前几何，页面按原生计分板行位置绘制。
                    _overlay.PostGeometry(_overlay.Width, _overlay.Height, _gameConfigScale, _gameConfigMirrored);
                }
                catch (Exception ex) { Log("push overlay state failed: " + ex.Message); }
            }
            SendHudState(_hudBriefOpen, null, true);
            SendShopState();
        }

        private void SendShopState()
        {
            // 把商店开关同步给主窗口与独立商店小窗（若存在）：主窗口据此显示/隐藏装备推荐板块。
            if (_webView != null && _webView.CoreWebView2 != null)
            {
                try
                {
                    _webView.CoreWebView2.PostWebMessageAsString("shop-open:" + (_shopOpen ? "1" : "0"));
                }
                catch (Exception ex)
                {
                    Log("post shop state failed: " + ex.Message);
                }
            }
            try
            {
                if (_shop != null && !_shop.IsDisposed) _shop.PostShopOpen(_shopOpen);
            }
            catch (Exception ex) { Log("post shop window state failed: " + ex.Message); }
        }

        private void SendLolOverlayState()
        {
            if (_webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                _webView.CoreWebView2.PostWebMessageAsString("lol-overlay:" + (_lolOverlayOpen ? "1" : "0"));
            }
            catch (Exception ex)
            {
                Log("post lol overlay state failed: " + ex.Message);
            }
        }

        private static string EscapeJson(string s)
        {
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "\\r").Replace("\n", "\\n");
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!_exiting && _closeToTray && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                HideToTray();
                return;
            }
            if (!_closing)
            {
                _closing = true;
                try { if (_hotkeyTimer != null) _hotkeyTimer.Stop(); } catch { }
                try { if (_overlayDirectorTimer != null) { _overlayDirectorTimer.Stop(); _overlayDirectorTimer.Dispose(); _overlayDirectorTimer = null; } } catch { }
                try { if (_splashFallbackTimer != null) { _splashFallbackTimer.Stop(); _splashFallbackTimer.Dispose(); _splashFallbackTimer = null; } } catch { }
                try { if (_revealDelayTimer != null) { _revealDelayTimer.Stop(); _revealDelayTimer.Dispose(); _revealDelayTimer = null; } } catch { }
                try
                {
                    if (_splashForm != null)
                    {
                        _splashForm.Hide();
                        _splashForm.Close();
                        _splashForm.Dispose();
                        _splashForm = null;
                    }
                }
                catch { _splashForm = null; }
                try
                {
                    if (_splashView != null)
                    {
                        if (!_splashView.IsDisposed) _splashView.Dispose();
                        _splashView = null;
                    }
                }
                catch { }
                try
                {
                    if (_tray != null)
                    {
                        _tray.Visible = false;
                        _tray.Dispose();
                        _tray = null;
                    }
                    if (_trayMenu != null)
                    {
                        _trayMenu.Dispose();
                        _trayMenu = null;
                    }
                }
                catch { }
                try
                {
                    MiniHudForm h = _hud;
                    _hud = null;
                    if (h != null)
                    {
                        h.FormClosed -= OnHudClosed;
                        try { h.Close(); } catch { }
                        try { h.Dispose(); } catch { }
                    }
                }
                catch { }
                try
                {
                    ShopOverlayForm sp = _shop;
                    _shop = null;
                    if (sp != null)
                    {
                        sp.FormClosed -= OnShopClosed;
                        try { sp.Close(); } catch { }
                        try { sp.Dispose(); } catch { }
                    }
                }
                catch { }
                try
                {
                    BpCoachForm bp = _bp;
                    _bp = null;
                    if (bp != null)
                    {
                        bp.FormClosed -= OnBpClosed;
                        try { bp.Close(); } catch { }
                        try { bp.Dispose(); } catch { }
                    }
                }
                catch { }
                try
                {
                    GameOverlayForm o = _overlay;
                    _overlay = null;
                    _overlayDesired = false;
                    _lolOverlayOpen = false;
                    if (o != null)
                    {
                        o.FormClosed -= OnOverlayClosed;
                        try { o.Close(); } catch { }
                        try { o.Dispose(); } catch { }
                    }
                }
                catch { }
                try
                {
                    if (_directorView != null)
                    {
                        if (!_directorView.IsDisposed) _directorView.Dispose();
                        _directorView = null;
                    }
                }
                catch { }
                try
                {
                    if (_webView != null)
                    {
                        _webView.Dispose();
                        _webView = null;
                    }
                }
                catch { }
                StopOwnedServer();
                Log("desktop exit");
            }
            base.OnFormClosing(e);
        }

        private void ShowOverlay()
        {
            if (_env == null || _closing) return;
            _overlayDesired = true;
            _shopOpen = false;
            _shopGameLinked = false;
            _econVisible = false;
            _hudBriefOpen = _hudPreference;
            try
            {
                if (_overlay == null || _overlay.IsDisposed)
                {
                    GameOverlayForm o = new GameOverlayForm(_env, Program.OverlayUrl, Log);
                    o.FormClosed += OnOverlayClosed;
                    o.Ready += delegate { PushOverlayState(); };
                    _overlay = o;
                }
                _overlay.ShowOverlayWindow();
                PushOverlayState();
            }
            catch (Exception ex)
            {
                _overlayDesired = false;
                Log("show overlay failed: " + ex);
            }
        }

        private void HideOverlay()
        {
            _overlayDesired = false;
            _shopOpen = false;
            _shopGameLinked = false;
            _econVisible = false;
            SendShopState();
            GameOverlayForm hiding = _overlay;
            if (_lolOverlayOpen)
            {
                // 独立的 LOL 助手悬浮窗仍开着：只收起主界面的 HUD 内容，不隐藏整张浮层。
                PushOverlayState();
                return;
            }
            GameOverlayForm o = hiding;
            if (o == null || o.IsDisposed) return;
            try { o.HideOverlayWindow(); } catch { }
            Log("overlay hidden");
        }

        private void ToggleLolOverlay()
        {
            if (_env == null || _closing) return;
            if (_lolOverlayOpen)
            {
                _lolOverlayOpen = false;
                PushOverlayState();
                if (!_overlayDesired && _overlay != null && !_overlay.IsDisposed)
                {
                    try { _overlay.HideOverlayWindow(); } catch { }
                }
                SendLolOverlayState();
                Log("lol assistant overlay hidden");
                return;
            }
            try
            {
                if (_overlay == null || _overlay.IsDisposed)
                {
                    GameOverlayForm o = new GameOverlayForm(_env, Program.OverlayUrl, Log);
                    o.FormClosed += OnOverlayClosed;
                    o.Ready += delegate { PushOverlayState(); };
                    _overlay = o;
                }
                _lolOverlayOpen = true;
                _overlay.ShowOverlayWindow();
                PushOverlayState();
                SendLolOverlayState();
                Log("lol assistant overlay shown");
            }
            catch (Exception ex)
            {
                _lolOverlayOpen = false;
                Log("show lol assistant overlay failed: " + ex);
            }
        }

        private void MinimizeGameWindow()
        {
            // 只最小化英雄联盟游戏窗口；LOL Coach 主窗、BP 窗口与悬浮层保持原状态。
            try
            {
                string[] names = new string[] { "League of Legends", "League of Legends (TM) Client" };
                foreach (string name in names)
                {
                    Process[] processes = Process.GetProcessesByName(name);
                    foreach (Process p in processes)
                    {
                        try
                        {
                            if (p.MainWindowHandle != IntPtr.Zero)
                            {
                                NativeMethods.ShowWindow(p.MainWindowHandle, 6);
                                Log("only game window minimized: " + name);
                                return;
                            }
                        }
                        catch { }
                        finally { try { p.Dispose(); } catch { } }
                    }
                }
                Log("minimize game window skipped: game window not found");
            }
            catch (Exception ex)
            {
                Log("minimize game window failed: " + ex.Message);
            }
        }

        private void OnOverlayClosed(object sender, FormClosedEventArgs e)
        {
            if (ReferenceEquals(_overlay, sender))
            {
                _overlay = null;
                _overlayDesired = false;
                _shopOpen = false;
                _shopGameLinked = false;
                _econVisible = false;
                _lolOverlayOpen = false;
                CloseShop();
                SendShopState();
                Log("overlay closed");
            }
        }

        private void OnHotkeyTick(object sender, EventArgs e)
        {
            if (_closing) return;
            if (DateTime.UtcNow >= _shopHotkeyNextReadUtc) RefreshShopHotkeys(false);
            bool shopDown = IsShopHotkeyDown();
            bool escDown = (NativeMethods.GetAsyncKeyState(0x1B) & 0x8000) != 0;
            bool tabDown = (NativeMethods.GetAsyncKeyState(0x09) & 0x8000) != 0;
            short leftState = NativeMethods.GetAsyncKeyState(0x01);
            short rightState = NativeMethods.GetAsyncKeyState(0x02);
            // 最低位 (0x0001) 表示「自上次调用以来按下过」：50ms 轮询间隔内按下又松开的快速点击也补获，
            // 避免玩家点计分板图标偶尔没反应。
            bool leftMouse = (leftState & 0x8000) != 0;
            bool rightMouse = (rightState & 0x8000) != 0;
            bool leftTap = !leftMouse && (leftState & 0x0001) != 0;
            bool rightTap = !rightMouse && (rightState & 0x0001) != 0;
            bool leftEdge = (leftMouse && !_mouseLeftWasDown) || leftTap;
            bool rightEdge = (rightMouse && !_mouseRightWasDown) || rightTap;
            _mouseLeftWasDown = leftMouse;
            _mouseRightWasDown = rightMouse;
            bool inGame = _overlayDesired && GameOverlayForm.IsGameForeground();
            if (shopDown && !_shopHotkeyWasDown && inGame)
            {
                _shopGameLinked = true;
                ToggleShop();
            }
            if (_shopOpen && _shopGameLinked && (!inGame || (escDown && !_escWasDown)))
                CloseShop();
            bool wantEconomy = inGame && tabDown && _overlay != null && !_overlay.IsDisposed;
            // 按住 Tab 期间持续（2 秒节流 + mtime 缓存）重读 game.cfg；玩家在游戏里改了 HUD 缩放/镜像也能跟上。
            bool hudChanged = false;
            if (wantEconomy) hudChanged = RefreshGameHudSettings(false);
            if (wantEconomy != _econVisible || (wantEconomy && hudChanged))
            {
                _econVisible = wantEconomy;
                PushOverlayState();
            }
            // 按住 Tab 打开原生计分板时，不显示/不切换任何遮挡窗口（浮层始终鼠标穿透）；
            // 只观察鼠标左/右键点击，把坐标与 HUD 设置发给页面，由页面按原生计分板几何命中技能图标。
            if ((leftEdge || rightEdge) && inGame && tabDown && _overlay != null && !_overlay.IsDisposed && _overlay.Visible)
            {
                try
                {
                    RefreshGameHudSettings(false);
                    Point local = _overlay.PointToClient(Cursor.Position);
                    Log("scoreboard click observed: " + (rightEdge ? "right" : "left") + " at " + local.X + "," + local.Y
                        + " overlay " + _overlay.Width + "x" + _overlay.Height
                        + " scale=" + _gameConfigScale.ToString(CultureInfo.InvariantCulture)
                        + " mirrored=" + (_gameConfigMirrored ? "1" : "0")
                        + ((rightEdge ? rightTap : leftTap) ? " (fast tap)" : ""));
                    _overlay.PostScoreboardClick(rightEdge ? "r" : "l", local.X, local.Y,
                        _overlay.Width, _overlay.Height, _gameConfigScale, _gameConfigMirrored);
                }
                catch (Exception ex) { Log("scoreboard click observe failed: " + ex.Message); }
            }
            _shopHotkeyWasDown = shopDown;
            _escWasDown = escDown;
        }

        /// <summary>读取游戏 game.cfg 的 HUD.GlobalScale / MirroredScoreboard（用于原生计分板命中几何与经济徽章定位），带 2 秒探测与 mtime 缓存；返回设置值是否发生变化。</summary>
        private bool RefreshGameHudSettings(bool force)
        {
            DateTime nowUtc = DateTime.UtcNow;
            if (!force && nowUtc < _gameConfigNextProbeUtc) return false;
            _gameConfigNextProbeUtc = nowUtc.AddSeconds(2);
            try
            {
                string cfgPath = null;
                string latestPath = null;
                DateTime latestStamp = DateTime.MinValue;
                // 游戏进程的 MainWindowHandle 在无边框全屏/某些启动方式下不可靠，优先复用商店热键同款配置目录收集。
                try
                {
                    List<string> dirs = ShopCollectConfigDirs();
                    foreach (string dir in dirs)
                    {
                        try
                        {
                            string candidate = Path.Combine(dir, "game.cfg");
                            if (!File.Exists(candidate)) continue;
                            DateTime candidateStamp = File.GetLastWriteTimeUtc(candidate);
                            if (candidateStamp > latestStamp) { latestStamp = candidateStamp; latestPath = candidate; }
                        }
                        catch { }
                    }
                }
                catch { }
                if (latestPath != null) cfgPath = latestPath;
                string[] names = new string[] { "League of Legends", "League of Legends (TM) Client" };
                if (cfgPath == null) foreach (string name in names)
                {
                    if (cfgPath != null) break;
                    Process[] processes = Process.GetProcessesByName(name);
                    foreach (Process p in processes)
                    {
                        try
                        {
                            if (p.MainWindowHandle == IntPtr.Zero) continue;
                            string exe = p.MainModule.FileName;
                            string candidate = Path.Combine(Path.GetDirectoryName(exe) ?? "", "Config", "game.cfg");
                            if (File.Exists(candidate)) { cfgPath = candidate; break; }
                        }
                        catch { }
                        finally { try { p.Dispose(); } catch { } }
                    }
                }
                if (cfgPath == null)
                {
                    Log("hud settings not found: game.cfg not located");
                    return false;
                }
                DateTime stamp = File.GetLastWriteTimeUtc(cfgPath);
                if (string.Equals(cfgPath, _gameConfigPath, StringComparison.OrdinalIgnoreCase) && stamp == _gameConfigStamp) return false;
                string[] lines;
                try { lines = File.ReadAllLines(cfgPath); }
                catch (Exception ex) { Log("hud settings read failed: " + ex.Message); return false; }
                string section = "";
                float scale = 0f;
                bool mirrored = false;
                foreach (string rawLine in lines)
                {
                    string line = rawLine.Trim();
                    if (line.Length == 0) continue;
                    if (line.StartsWith("[") && line.EndsWith("]"))
                    {
                        section = line.Substring(1, line.Length - 2).Trim();
                        continue;
                    }
                    if (!string.Equals(section, "HUD", StringComparison.OrdinalIgnoreCase)) continue;
                    int eq = line.IndexOf('=');
                    if (eq <= 0) continue;
                    string key = line.Substring(0, eq).Trim();
                    string value = line.Substring(eq + 1).Trim();
                    if (string.Equals(key, "GlobalScale", StringComparison.OrdinalIgnoreCase))
                    {
                        float parsed;
                        if (float.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out parsed))
                            scale = Math.Max(0f, Math.Min(1f, parsed));
                    }
                    else if (string.Equals(key, "MirroredScoreboard", StringComparison.OrdinalIgnoreCase))
                    {
                        mirrored = value == "1" || value.Equals("true", StringComparison.OrdinalIgnoreCase);
                    }
                }
                _gameConfigPath = cfgPath;
                _gameConfigStamp = stamp;
                bool changed = _gameConfigScale != scale || _gameConfigMirrored != mirrored;
                _gameConfigScale = scale;
                _gameConfigMirrored = mirrored;
                Log("hud settings read: GlobalScale=" + scale.ToString(CultureInfo.InvariantCulture)
                    + " MirroredScoreboard=" + (mirrored ? "1" : "0") + " path=" + cfgPath);
                return changed;
            }
            catch (Exception ex) { Log("hud settings probe failed: " + ex.Message); return false; }
        }

        private sealed class ShopHotkeyBinding
        {
            internal readonly int Vk;
            internal readonly bool Ctrl;
            internal readonly bool Alt;
            internal readonly bool Shift;
            internal readonly string Raw;

            internal ShopHotkeyBinding(int vk, bool ctrl, bool alt, bool shift, string raw)
            {
                Vk = vk; Ctrl = ctrl; Alt = alt; Shift = shift; Raw = raw;
            }
        }

        private sealed class ShopHotkeyRead
        {
            internal bool Found;
            internal ShopHotkeyBinding[] Bindings = new ShopHotkeyBinding[0];
            internal string Raw = "";
            internal string Source = "";
            internal string Path = "";
        }

        private static readonly Dictionary<string, int> ShopNamedKeys = new Dictionary<string, int>
        {
            { "space", 0x20 }, { "spacebar", 0x20 }, { "tab", 0x09 }, { "esc", 0x1B }, { "escape", 0x1B },
            { "enter", 0x0D }, { "return", 0x0D }, { "backspace", 0x08 }, { "back", 0x08 },
            { "delete", 0x2E }, { "del", 0x2E }, { "insert", 0x2D }, { "ins", 0x2D },
            { "home", 0x24 }, { "end", 0x23 }, { "pageup", 0x21 }, { "pagedown", 0x22 },
            { "uparrow", 0x26 }, { "up", 0x26 }, { "downarrow", 0x28 }, { "down", 0x28 },
            { "leftarrow", 0x25 }, { "left", 0x25 }, { "rightarrow", 0x27 }, { "right", 0x27 },
            { "capslock", 0x14 }, { "numlock", 0x90 }, { "scrolllock", 0x91 }, { "pause", 0x13 }, { "printscreen", 0x2C },
            { "mousebutton1", 0x01 }, { "mouse1", 0x01 }, { "button1", 0x01 },
            { "mousebutton2", 0x02 }, { "mouse2", 0x02 }, { "button2", 0x02 },
            { "mousebutton3", 0x04 }, { "mouse3", 0x04 }, { "button3", 0x04 },
            { "mousebutton4", 0x05 }, { "mouse4", 0x05 }, { "button4", 0x05 },
            { "mousebutton5", 0x06 }, { "mouse5", 0x06 }, { "button5", 0x06 },
            { "numadd", 0x6B }, { "numsubtract", 0x6D }, { "nummultiply", 0x6A }, { "numdivide", 0x6F }, { "numdecimal", 0x6E }
        };

        private static string ShopCompact(string token)
        {
            return Regex.Replace((token ?? "").Trim().ToLowerInvariant(), @"[\s_-]+", "");
        }

        private static int ShopKeyTokenToVk(string token)
        {
            string raw = (token ?? "").Trim();
            if (raw.Length == 1)
            {
                char ch = Char.ToLowerInvariant(raw[0]);
                if (ch >= 'a' && ch <= 'z') return 0x41 + (ch - 'a');
                if (ch >= '0' && ch <= '9') return 0x30 + (ch - '0');
                switch (raw)
                {
                    case "`": return 0xC0;
                    case "-": return 0xBD;
                    case "=": return 0xBB;
                    case "[": return 0xDB;
                    case "]": return 0xDD;
                    case "\\": return 0xDC;
                    case ";": return 0xBA;
                    case "'": return 0xDE;
                    case ",": return 0xBC;
                    case ".": return 0xBE;
                    case "/": return 0xBF;
                }
                return 0;
            }
            string key = ShopCompact(raw);
            int vk;
            if (ShopNamedKeys.TryGetValue(key, out vk)) return vk;
            if (key.Length >= 2 && key.Length <= 3 && key[0] == 'f')
            {
                int n;
                if (Int32.TryParse(key.Substring(1), out n) && n >= 1 && n <= 24) return 0x70 + n - 1;
            }
            string numPart = null;
            if (key.StartsWith("numpad")) numPart = key.Substring(6);
            else if (key.StartsWith("num")) numPart = key.Substring(3);
            if (numPart != null && numPart.Length == 1)
            {
                int n;
                if (Int32.TryParse(numPart, out n) && n >= 0 && n <= 9) return 0x60 + n;
            }
            return 0;
        }

        private static ShopHotkeyBinding ShopParseBinding(string raw)
        {
            string text = (raw ?? "").Trim();
            MatchCollection matches = Regex.Matches(text, @"\[([^\]]*)\]");
            if (matches.Count == 0) return null;
            bool ctrl = false, alt = false, shift = false;
            string keyToken = "";
            foreach (Match m in matches)
            {
                string token = m.Groups[1].Value.Trim();
                if (token.Length == 0) continue;
                string c = ShopCompact(token);
                if (c == "ctrl" || c == "control") { ctrl = true; continue; }
                if (c == "alt") { alt = true; continue; }
                if (c == "shift") { shift = true; continue; }
                if (keyToken.Length == 0) keyToken = token;
            }
            if (keyToken.Length == 0) return null;
            int vk = ShopKeyTokenToVk(keyToken);
            if (vk == 0) return null;
            return new ShopHotkeyBinding(vk, ctrl, alt, shift, text);
        }

        private static List<ShopHotkeyBinding> ShopParseBindings(string value)
        {
            string text = (value ?? "").Trim();
            List<string> parts = new List<string>();
            StringBuilder cur = new StringBuilder();
            int depth = 0;
            foreach (char ch in text)
            {
                if (ch == '[') depth++;
                else if (ch == ']') depth = Math.Max(0, depth - 1);
                if (ch == ',' && depth == 0)
                {
                    if (cur.ToString().Trim().Length > 0) parts.Add(cur.ToString().Trim());
                    cur.Length = 0;
                }
                else cur.Append(ch);
            }
            if (cur.ToString().Trim().Length > 0) parts.Add(cur.ToString().Trim());
            List<ShopHotkeyBinding> bindings = new List<ShopHotkeyBinding>();
            foreach (string part in parts)
            {
                ShopHotkeyBinding b = ShopParseBinding(part);
                if (b != null) bindings.Add(b);
            }
            return bindings;
        }

        private static string ShopExtractFromPersisted(string text)
        {
            Match m = Regex.Match(text ?? "", "\"name\"\\s*:\\s*\"evtOpenShop\"[\\s\\S]{0,160}?\"value\"\\s*:\\s*\"([^\"]*)\"");
            return m.Success ? m.Groups[1].Value : null;
        }

        private static string ShopExtractFromIni(string text)
        {
            Match m = Regex.Match(text ?? "", @"^\s*evtOpenShop\s*=\s*(.*?)\s*$", RegexOptions.Multiline);
            return m.Success ? m.Groups[1].Value : null;
        }

        private static void ShopAddDir(List<string> dirs, HashSet<string> seen, string dir)
        {
            if (string.IsNullOrEmpty(dir)) return;
            try
            {
                string full = Path.GetFullPath(dir).TrimEnd('\\');
                if (seen.Add(full.ToLowerInvariant())) dirs.Add(full);
            }
            catch { }
        }

        private static void ShopAddInstallConfigs(List<string> dirs, HashSet<string> seen, string installDir)
        {
            if (string.IsNullOrEmpty(installDir)) return;
            ShopAddDir(dirs, seen, Path.Combine(installDir, "Game", "Config"));
            ShopAddDir(dirs, seen, Path.Combine(installDir, "Config"));
            ShopAddDir(dirs, seen, Path.Combine(installDir, "League of Legends", "Game", "Config"));
        }

        private static List<string> ShopCollectConfigDirs()
        {
            List<string> dirs = new List<string>();
            HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            string envDir = Environment.GetEnvironmentVariable("LOLCOACH_LOL_CONFIG_DIR");
            if (!string.IsNullOrEmpty(envDir)) ShopAddDir(dirs, seen, envDir);
            string envIni = Environment.GetEnvironmentVariable("LOLCOACH_LOL_INPUT_INI");
            if (!string.IsNullOrEmpty(envIni))
            {
                try { ShopAddDir(dirs, seen, Path.GetDirectoryName(envIni)); } catch { }
            }
            try
            {
                string[] names = new string[] { "LeagueClientUx", "League of Legends" };
                foreach (string name in names)
                {
                    Process[] procs = Process.GetProcessesByName(name);
                    foreach (Process p in procs)
                    {
                        try
                        {
                            string cur = Path.GetDirectoryName(p.MainModule.FileName);
                            for (int i = 0; i < 6 && !string.IsNullOrEmpty(cur); i++)
                            {
                                ShopAddInstallConfigs(dirs, seen, cur);
                                cur = Path.GetDirectoryName(cur);
                            }
                        }
                        catch { }
                        finally { try { p.Dispose(); } catch { } }
                    }
                }
            }
            catch { }

            List<string> roots = new List<string>();
            string wegame = Environment.GetEnvironmentVariable("WeGameAppsDir");
            if (!string.IsNullOrEmpty(wegame)) roots.Add(wegame);
            foreach (string drive in new string[] { "C:\\", "D:\\", "E:\\", "F:\\" })
            {
                roots.Add(Path.Combine(drive, "WeGameApps"));
                roots.Add(Path.Combine(drive, "Riot Games"));
            }
            foreach (string envName in new string[] { "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432" })
            {
                string pf = Environment.GetEnvironmentVariable(envName);
                if (!string.IsNullOrEmpty(pf)) roots.Add(Path.Combine(pf, "Riot Games"));
            }
            roots.Add("C:\\WeGameApps\\英雄联盟（含经典模式）");
            roots.Add("C:\\Riot Games\\League of Legends");
            foreach (string root in roots)
            {
                try
                {
                    if (!Directory.Exists(root)) continue;
                    ShopAddInstallConfigs(dirs, seen, root);
                    foreach (string sub in Directory.GetDirectories(root)) ShopAddInstallConfigs(dirs, seen, sub);
                }
                catch { }
            }
            return dirs;
        }

        private ShopHotkeyRead ShopDetectConfiguredHotkey()
        {
            List<string> dirs = ShopCollectConfigDirs();
            ShopHotkeyRead best = new ShopHotkeyRead();
            DateTime bestTime = DateTime.MinValue;
            foreach (string dir in dirs)
            {
                string[] fileNames = new string[] { "PersistedSettings.json", "input.ini" };
                foreach (string fileName in fileNames)
                {
                    string path = Path.Combine(dir, fileName);
                    try
                    {
                        if (!File.Exists(path)) continue;
                        string text = File.ReadAllText(path);
                        string raw = fileName == "PersistedSettings.json" ? ShopExtractFromPersisted(text) : ShopExtractFromIni(text);
                        if (raw == null) continue;
                        List<ShopHotkeyBinding> bindings = ShopParseBindings(raw);
                        if (bindings.Count == 0) continue;
                        DateTime mtime = File.GetLastWriteTimeUtc(path);
                        if (!best.Found || mtime > bestTime)
                        {
                            best.Found = true;
                            best.Bindings = bindings.ToArray();
                            best.Raw = raw;
                            best.Source = fileName;
                            best.Path = path;
                            bestTime = mtime;
                        }
                    }
                    catch { }
                }
            }
            return best;
        }

        private void RefreshShopHotkeys(bool force)
        {
            DateTime now = DateTime.UtcNow;
            if (!force && now < _shopHotkeyNextReadUtc) return;
            _shopHotkeyNextReadUtc = now.AddSeconds(2.5);
            try
            {
                ShopHotkeyRead read = ShopDetectConfiguredHotkey();
                if (read.Found)
                {
                    string sig = read.Source + "|" + read.Raw + "|" + read.Path;
                    _shopHotkeys = read.Bindings;
                    if (sig != _shopHotkeySignature)
                    {
                        _shopHotkeySignature = sig;
                        _shopHotkeyWasDown = false;
                        Log("shop hotkey loaded: " + read.Raw + " from " + read.Source + " (" + read.Path + ")");
                    }
                    return;
                }
                if (_shopHotkeySignature != "__fallback__")
                {
                    _shopHotkeySignature = "__fallback__";
                    _shopHotkeys = new ShopHotkeyBinding[] { new ShopHotkeyBinding(0x50, false, false, false, "[p]") };
                    _shopHotkeyWasDown = false;
                    Log("shop hotkey fallback P: no evtOpenShop setting found");
                }
            }
            catch (Exception ex)
            {
                Log("shop hotkey read error: " + ex.Message);
            }
        }

        private static bool ShopIsKeyDown(int vk)
        {
            return (NativeMethods.GetAsyncKeyState(vk) & 0x8000) != 0;
        }

        private bool IsShopHotkeyDown()
        {
            ShopHotkeyBinding[] list = _shopHotkeys;
            if (list == null || list.Length == 0) return false;
            bool ctrl = ShopIsKeyDown(0x11);
            bool alt = ShopIsKeyDown(0x12);
            bool shift = ShopIsKeyDown(0x10);
            for (int i = 0; i < list.Length; i++)
            {
                ShopHotkeyBinding b = list[i];
                if (ctrl == b.Ctrl && alt == b.Alt && shift == b.Shift && ShopIsKeyDown(b.Vk)) return true;
            }
            return false;
        }

        private void ToggleShop()
        {
            if (_closing) return;
            if (_shopOpen)
            {
                CloseShop();
                return;
            }
            if (!_overlayDesired || _overlay == null || _overlay.IsDisposed) return;
            _shopOpen = true;
            PushOverlayState();
            Log("shop overlay shown");
        }

        private void CloseShop()
        {
            bool wasOpen = _shopOpen;
            _shopOpen = false;
            _shopGameLinked = false;
            if (!wasOpen) return;
            PushOverlayState();
            Log("shop overlay closed");
        }

        private void OnShopClosed(object sender, FormClosedEventArgs e)
        {
            if (ReferenceEquals(_shop, sender))
            {
                _shop = null;
                _shopGameLinked = false;
                Log("shop overlay closed by host");
            }
        }

        private void SendUpdateJson(Dictionary<string, object> payload)
        {
            if (payload == null) return;
            string json;
            try { json = new JavaScriptSerializer().Serialize(payload); }
            catch { return; }
            Action send = delegate
            {
                try
                {
                    if (!_closing && _webView != null && _webView.CoreWebView2 != null)
                        _webView.CoreWebView2.PostWebMessageAsString(json);
                }
                catch { }
            };
            try
            {
                if (IsDisposed || !IsHandleCreated) return;
                if (InvokeRequired) BeginInvoke(send); else send();
            }
            catch { }
        }

        private void SendUpdateStage(string stage, string message, int percent, long received, long total)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["kind"] = "update-progress";
            payload["stage"] = stage;
            payload["message"] = message;
            payload["percent"] = percent;
            payload["received"] = received;
            payload["total"] = total;
            SendUpdateJson(payload);
        }

        private void FailUpdate(string message)
        {
            _updateApplying = false;
            if (_updateCts != null) { try { _updateCts.Dispose(); } catch { } _updateCts = null; }
            Log("update failed: " + message);
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["kind"] = "update-progress";
            payload["stage"] = "error";
            payload["message"] = message;
            SendUpdateJson(payload);
        }

        private bool LastAutoCheckToday()
        {
            string raw = _updateSettings != null ? _updateSettings.LastCheckAt : "";
            if (string.IsNullOrEmpty(raw)) return false;
            DateTime dt;
            if (!DateTime.TryParse(raw, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out dt)) return false;
            return dt.ToLocalTime().Date == DateTime.Today;
        }

        private void SaveUpdateSettingsQuiet()
        {
            string error;
            if (!UpdateManager.SaveSettings(_root, _updateSettings, out error))
                Log("save update settings failed: " + error);
        }

        private void PostUi(Action action)
        {
            if (action == null) return;
            try
            {
                if (IsDisposed || !IsHandleCreated) return;
                if (InvokeRequired) BeginInvoke(action); else action();
            }
            catch { }
        }

        private void StartAutoUpdateCheck()
        {
            if (_autoCheckStarted) return;
            _autoCheckStarted = true;
            Log("auto update check scheduled in 10s");
            Task.Run(async delegate
            {
                try { await Task.Delay(10000); } catch { return; }
                PostUi(new Action(delegate
                {
                    if (_closing) return;
                    if (!_updateSettings.AutoCheck) { Log("auto update check skipped: disabled"); return; }
                    if (LastAutoCheckToday()) { Log("auto update check skipped: already checked today"); return; }
                    RunAutoUpdateCheck();
                }));
            });
        }

        private void RunAutoUpdateCheck()
        {
            if (_closing || _updateApplying) return;
            if (!_updateSettings.AutoCheck) return;
            if (LastAutoCheckToday()) return;
            _updateSettings.LastCheckAt = DateTime.Now.ToString("o", CultureInfo.InvariantCulture);
            SaveUpdateSettingsQuiet();
            Log("auto update check started");
            string manifestUrl = UpdateManager.ManifestUrl();
            Task.Run(delegate
            {
                UpdateCheckOutcome outcome = UpdateManager.Check(manifestUrl);
                PostUi(delegate { ApplyCheckOutcome(outcome, true); });
            });
        }

        private Dictionary<string, object> BuildCheckPayload(UpdateCheckOutcome outcome, bool auto)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["kind"] = "update-result";
            payload["ok"] = outcome.Ok;
            payload["online"] = true;
            payload["currentVersion"] = Program.ExpectedVersion;
            payload["hasUpdate"] = outcome.Ok && outcome.HasUpdate;
            payload["desktop"] = true;
            payload["auto"] = auto;
            payload["autoCheck"] = _updateSettings.AutoCheck;
            payload["ignoredVersion"] = _updateSettings.IgnoredVersion ?? "";
            payload["lastCheckAt"] = _updateSettings.LastCheckAt ?? "";
            payload["ignored"] = false;
            if (!outcome.Ok)
            {
                payload["latestVersion"] = "";
                payload["message"] = "检查更新失败：" + outcome.Error;
                payload["error"] = outcome.Error;
                payload["code"] = outcome.ErrorCode;
            }
            else
            {
                UpdateInfo info = outcome.Info;
                payload["latestVersion"] = info.Version;
                payload["title"] = info.Title;
                payload["notes"] = info.Notes.ToArray();
                payload["size"] = info.Size;
                payload["pageUrl"] = info.PageUrl;
                payload["publishedAt"] = info.PublishedAt;
                payload["url"] = info.Url;
                payload["fileName"] = "LOL-Coach-v" + info.Version + "-win-x64.zip";
                payload["ignored"] = string.Equals(_updateSettings.IgnoredVersion ?? "", info.Version, StringComparison.OrdinalIgnoreCase);
                payload["message"] = outcome.HasUpdate
                    ? ("发现新版本 v" + info.Version + "（当前 v" + Program.ExpectedVersion + "）")
                    : ("当前已是最新版本 v" + Program.ExpectedVersion);
            }
            return payload;
        }

        private void ApplyCheckOutcome(UpdateCheckOutcome outcome, bool auto)
        {
            if (outcome.Ok)
            {
                if (outcome.HasUpdate)
                {
                    _updateAvailable = outcome.Info;
                    _updateSettings.LastResult = outcome.Info;
                }
                else
                {
                    _updateAvailable = null;
                    _updateSettings.LastResult = null;
                }
                SaveUpdateSettingsQuiet();
            }
            if (auto)
            {
                Log("auto update check " + (outcome.Ok
                    ? ("ok latest=" + outcome.Info.Version + " hasUpdate=" + (outcome.HasUpdate ? "1" : "0"))
                    : ("failed: " + outcome.Error)));
                SendUpdateState();
                return;
            }
            if (!outcome.Ok) Log("update check failed: " + outcome.Error);
            else Log("update check ok: latest=" + outcome.Info.Version + " hasUpdate=" + (outcome.HasUpdate ? "1" : "0"));
            SendUpdateJson(BuildCheckPayload(outcome, false));
            SendUpdateState();
        }

        private void SendUpdateState()
        {
            PostUi(delegate
            {
                Dictionary<string, object> payload = new Dictionary<string, object>();
                payload["kind"] = "update-state";
                payload["currentVersion"] = Program.ExpectedVersion;
                payload["autoCheck"] = _updateSettings.AutoCheck;
                payload["ignoredVersion"] = _updateSettings.IgnoredVersion ?? "";
                payload["lastCheckAt"] = _updateSettings.LastCheckAt ?? "";
                payload["laterAck"] = _updateLaterAck;
                bool hasNewer = _updateAvailable != null && UpdateManager.CompareVersions(_updateAvailable.Version, Program.ExpectedVersion) > 0;
                payload["available"] = hasNewer ? UpdateManager.InfoPayload(_updateAvailable) : null;
                bool ready = _updateReady && _readyInfo != null;
                payload["ready"] = ready ? UpdateManager.InfoPayload(_readyInfo) : null;
                SendUpdateJson(payload);
            });
        }

        private void SetAutoUpdateCheck(bool on)
        {
            if (_updateSettings.AutoCheck != on)
            {
                _updateSettings.AutoCheck = on;
                SaveUpdateSettingsQuiet();
                Log("auto update check preference=" + (on ? "on" : "off"));
            }
            SendUpdateState();
        }

        private void IgnoreUpdateVersion(string version)
        {
            string v = version;
            if (string.IsNullOrEmpty(v) && _updateAvailable != null) v = _updateAvailable.Version;
            v = (v ?? "").Trim().TrimStart('v', 'V');
            if (v.Length == 0) return;
            _updateSettings.IgnoredVersion = v;
            SaveUpdateSettingsQuiet();
            Log("update version ignored: " + v);
            SendUpdateState();
        }

        private void RunUpdateCheck()
        {
            if (_updateApplying) return;
            Log("update check requested");
            string manifestUrl = UpdateManager.ManifestUrl();
            Task.Run(delegate
            {
                UpdateCheckOutcome outcome = UpdateManager.Check(manifestUrl);
                PostUi(delegate { ApplyCheckOutcome(outcome, false); });
            });
        }

        private void RunUpdateCancel()
        {
            if (!_updateApplying || _updateReady) return;
            CancellationTokenSource cts = _updateCts;
            if (cts == null) return;
            Log("update cancel requested");
            try { cts.Cancel(); } catch { }
        }

        private void HandleUpdateCancelled()
        {
            _updateApplying = false;
            if (_updateCts != null) { try { _updateCts.Dispose(); } catch { } _updateCts = null; }
            Log("update download cancelled");
            PostUi(delegate
            {
                SendUpdateState();
                SendUpdateStage("cancelled", "已取消下载。", 0, 0, 0);
            });
        }

        private void RunUpdateLater()
        {
            if (!_updateReady) return;
            _updateLaterAck = true;
            Log("update deferred to next startup");
            SendUpdateStage("later", "已保存更新，下次启动软件时会自动完成安装并重启。", 100, _readyInfo.Size, _readyInfo.Size);
        }

        private void RunUpdateRestart()
        {
            if (_updateApplying || !_updateReady || _readyInfo == null) return;
            _updateApplying = true;
            Log("update restart requested");
            SendUpdateStage("installing", "正在安装更新并重启软件…", 100, _readyInfo.Size, _readyInfo.Size);
            string applyError = "";
            bool launched = UpdateManager.LaunchApply(_root, _readyAppRoot, Process.GetCurrentProcess().Id, Application.ExecutablePath, _readyZipPath, out applyError);
            if (!launched)
            {
                FailUpdate(applyError);
                return;
            }
            try { Thread.Sleep(300); } catch { }
            _exiting = true;
            _updateApplying = false;
            Log("update v" + _readyInfo.Version + " applying; exiting for restart");
            try { Close(); } catch { try { Application.Exit(); } catch { } }
        }

        private void RunUpdateInstall()
        {
            if (_updateApplying) return;
            if (_updateReady) { RunUpdateRestart(); return; }
            _updateApplying = true;
            _updateLaterAck = false;
            _updateCts = new CancellationTokenSource();
            CancellationToken token = _updateCts.Token;
            Log("update install requested");
            Task.Run(delegate
            {
                try
                {
                    SendUpdateStage("checking", "正在获取最新版本信息…", -1, 0, 0);
                    UpdateCheckOutcome outcome = UpdateManager.Check(UpdateManager.ManifestUrl());
                    if (!outcome.Ok) { FailUpdate(outcome.Error); return; }
                    if (!outcome.HasUpdate)
                    {
                        FailUpdate("当前已是最新版本 v" + Program.ExpectedVersion + "，无需更新。");
                        return;
                    }
                    UpdateInfo info = outcome.Info;
                    if (string.IsNullOrEmpty(info.Url))
                    {
                        FailUpdate("更新清单缺少安装包下载地址，无法自动更新。");
                        return;
                    }
                    if (string.IsNullOrEmpty(info.Sha256))
                    {
                        FailUpdate("更新清单缺少 SHA256 校验值，无法验证安装包，已停止更新。");
                        return;
                    }
                    if (token.IsCancellationRequested) { HandleUpdateCancelled(); return; }
                    Directory.CreateDirectory(_updateDir);
                    string zipPath = Path.Combine(_updateDir, "download-v" + info.Version + ".zip");
                    PostUi(delegate
                    {
                        _updateAvailable = info;
                        _updateSettings.LastResult = info;
                        SaveUpdateSettingsQuiet();
                    });
                    SendUpdateStage("downloading", "正在下载新版本 v" + info.Version + "…", 0, 0, info.Size);
                    Action<long, long> progress = delegate(long received, long total)
                    {
                        if (token.IsCancellationRequested) return;
                        int pct = total > 0 ? (int)Math.Min(100, received * 100 / total) : -1;
                        SendUpdateStage("downloading", "正在下载新版本 v" + info.Version + "…", pct, received, total);
                    };
                    string downloadError = "";
                    bool downloaded = UpdateManager.Download(info.Url, zipPath, info.Size, progress, token, out downloadError);
                    if (!downloaded)
                    {
                        if (token.IsCancellationRequested) { HandleUpdateCancelled(); return; }
                        FailUpdate(downloadError);
                        return;
                    }
                    if (token.IsCancellationRequested) { HandleUpdateCancelled(); return; }
                    SendUpdateStage("verifying", "下载完成，正在校验更新包（SHA256）…", 100, info.Size, info.Size);
                    string actualHash = "";
                    string verifyError = "";
                    bool verified = UpdateManager.VerifyFile(zipPath, info.Size, info.Sha256, out actualHash, out verifyError);
                    if (!verified) { FailUpdate(verifyError); return; }
                    if (token.IsCancellationRequested) { HandleUpdateCancelled(); return; }
                    SendUpdateStage("extracting", "校验通过，正在解压更新包…", 100, info.Size, info.Size);
                    string stagingDir = Path.Combine(_updateDir, "staging-v" + info.Version);
                    string extractError = "";
                    string appRoot = UpdateManager.ExtractAndLocate(zipPath, stagingDir, out extractError);
                    if (appRoot == null) { FailUpdate(extractError); return; }
                    if (token.IsCancellationRequested) { HandleUpdateCancelled(); return; }
                    string markerError = "";
                    if (!UpdateManager.SavePendingUpdate(_root, info.Version, appRoot, zipPath, out markerError))
                    {
                        FailUpdate(markerError);
                        return;
                    }
                    _readyAppRoot = appRoot;
                    _readyZipPath = zipPath;
                    _readyInfo = info;
                    _updateReady = true;
                    _updateAvailable = info;
                    _updateApplying = false;
                    if (_updateCts != null) { try { _updateCts.Dispose(); } catch { } _updateCts = null; }
                    Log("update v" + info.Version + " ready at " + appRoot);
                    PostUi(delegate
                    {
                        _updateLaterAck = false;
                        SendUpdateState();
                        SendUpdateStage("ready", "更新包已下载并校验完成，可以立即重启安装。", 100, info.Size, info.Size);
                    });
                }
                catch (OperationCanceledException)
                {
                    HandleUpdateCancelled();
                }
                catch (Exception ex)
                {
                    if (token.IsCancellationRequested) HandleUpdateCancelled();
                    else FailUpdate("更新过程出错：" + ex.Message);
                }
            });
        }

        private void StopOwnedServer()
        {
            Process p = _server;
            _server = null;
            if (p == null) return;
            Log("stopping owned server pid=" + p.Id);
            try
            {
                if (!p.HasExited)
                {
                    try { p.StandardInput.Close(); } catch { }
                    if (!p.WaitForExit(1500))
                    {
                        try { p.Kill(); } catch { }
                        try { p.WaitForExit(1500); } catch { }
                    }
                }
            }
            catch (Exception ex)
            {
                Log("stop server error: " + ex.Message);
            }
            try { p.Dispose(); } catch { }
        }

        internal void Log(string message)
        {
            try
            {
                lock (_logLock)
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(_logFile));
                    File.AppendAllText(
                        _logFile,
                        DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + message + Environment.NewLine,
                        new UTF8Encoding(false));
                }
            }
            catch { }
        }
    }

    internal sealed class GameOverlayForm : Form
    {
        private readonly CoreWebView2Environment _env;
        private readonly string _url;
        private readonly Action<string> _log;
        private WebView2 _webView;
        private bool _initialized;
        private bool _closing;
        internal event Action Ready;

        internal GameOverlayForm(CoreWebView2Environment env, string url, Action<string> log)
        {
            _env = env;
            _url = url;
            _log = log;
            Text = "LOL Coach · 局内悬浮层";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            MinimizeBox = false;
            MaximizeBox = false;
            ControlBox = false;
            Width = Math.Max(800, Screen.PrimaryScreen.Bounds.Width);
            Height = Math.Max(500, Screen.PrimaryScreen.Bounds.Height);
            AutoScaleMode = AutoScaleMode.None;
            BackColor = Color.FromArgb(255, 0, 255);
            TransparencyKey = Color.FromArgb(255, 0, 255);
            DoubleBuffered = true;
            try { Font = new Font("Microsoft YaHei UI", 9F, FontStyle.Regular, GraphicsUnit.Point); } catch { }

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.Margin = new Padding(0);
            _webView.DefaultBackgroundColor = Color.Transparent;
            Controls.Add(_webView);
            Shown += OnShownHandler;
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                // 点击穿透 + 不抢焦点 + 不在任务栏/Alt-Tab 出现 + 透明叠层。
                // 浮层始终带 WS_EX_TRANSPARENT：按住 Tab 也不再关闭穿透、不绘制遮挡原生计分板的窗口。
                cp.ExStyle |= 0x00000020 | 0x00000080 | 0x08000000 | 0x00080000;
                return cp;
            }
        }

        /// <summary>按住 Tab 时把观察到的鼠标点击坐标与 HUD 设置发给页面（浮层本身始终点击穿透，不吞点击）。</summary>
        internal void PostScoreboardClick(string button, int x, int y, int width, int height, float globalScale, bool mirrored)
        {
            if (_webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                string message = "overlay-scoreboard-click:" + button + ":"
                    + x.ToString(CultureInfo.InvariantCulture) + ","
                    + y.ToString(CultureInfo.InvariantCulture) + ","
                    + width.ToString(CultureInfo.InvariantCulture) + ","
                    + height.ToString(CultureInfo.InvariantCulture) + ","
                    + globalScale.ToString("0.####", CultureInfo.InvariantCulture) + ","
                    + (mirrored ? "1" : "0");
                _webView.CoreWebView2.PostWebMessageAsString(message);
            }
            catch (Exception ex)
            {
                if (_log != null) _log("overlay post scoreboard click failed: " + ex.Message);
            }
        }

        internal void ShowOverlayWindow()
        {
            if (_closing) return;
            PositionOverlay();
            if (!Visible) Show();
            TopMost = true;
            PositionOverlay();
        }

        internal void HideOverlayWindow()
        {
            if (Visible) Hide();
        }

        internal void PostState(bool hud, bool shop, bool economy, bool lol)
        {
            if (_webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                _webView.CoreWebView2.PostWebMessageAsString("overlay-hud:" + (hud ? "1" : "0"));
                _webView.CoreWebView2.PostWebMessageAsString("overlay-shop:" + (shop ? "1" : "0"));
                _webView.CoreWebView2.PostWebMessageAsString("overlay-economy:" + (economy ? "1" : "0"));
                _webView.CoreWebView2.PostWebMessageAsString("overlay-lol:" + (lol ? "1" : "0"));
            }
            catch (Exception ex)
            {
                if (_log != null) _log("overlay post state failed: " + ex.Message);
            }
        }

        /// <summary>把浮层几何（宽高、HUD.GlobalScale、MirroredScoreboard）发给页面，供 Tab 经济徽章对齐原生计分板。</summary>
        internal void PostGeometry(int width, int height, float globalScale, bool mirrored)
        {
            if (_webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                string message = "overlay-geometry:"
                    + width.ToString(CultureInfo.InvariantCulture) + ","
                    + height.ToString(CultureInfo.InvariantCulture) + ","
                    + globalScale.ToString("0.####", CultureInfo.InvariantCulture) + ","
                    + (mirrored ? "1" : "0");
                _webView.CoreWebView2.PostWebMessageAsString(message);
            }
            catch (Exception ex)
            {
                if (_log != null) _log("overlay post geometry failed: " + ex.Message);
            }
        }

        internal static bool IsGameForeground()
        {
            try
            {
                IntPtr fg = NativeMethods.GetForegroundWindow();
                if (fg == IntPtr.Zero) return false;
                uint pid;
                NativeMethods.GetWindowThreadProcessId(fg, out pid);
                if (pid == 0) return false;
                try
                {
                    using (Process p = Process.GetProcessById((int)pid))
                    {
                        string name = p.ProcessName;
                        return name == "League of Legends" || name == "League of Legends (TM) Client";
                    }
                }
                catch { return false; }
            }
            catch { return false; }
        }

        internal static Rectangle CurrentGameBounds()
        {
            try
            {
                string[] names = new string[] { "League of Legends", "League of Legends (TM) Client" };
                foreach (string name in names)
                {
                    Process[] processes = Process.GetProcessesByName(name);
                    foreach (Process p in processes)
                    {
                        try
                        {
                            if (p.MainWindowHandle != IntPtr.Zero)
                            {
                                NativeMethods.RECT r;
                                if (NativeMethods.GetWindowRect(p.MainWindowHandle, out r))
                                {
                                    Rectangle rect = Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
                                    if (rect.Width >= 800 && rect.Height >= 500) return rect;
                                }
                            }
                        }
                        catch { }
                        finally { try { p.Dispose(); } catch { } }
                    }
                }
            }
            catch { }
            return Screen.PrimaryScreen.Bounds;
        }

        private void PositionOverlay()
        {
            Rectangle game = CurrentGameBounds();
            // v2.1：整张透明浮层与游戏客户区同大。所有局内 HUD 都在这张窗内用 HTML 定位，
            // 不再移动浮层或按单行高度缩放，也不再有独立的置顶小窗 / 商店窗口。
            if (Width != game.Width || Height != game.Height || Left != game.Left || Top != game.Top)
                Bounds = new Rectangle(game.Left, game.Top, game.Width, game.Height);
        }

        private void ApplyPreferredHeight(int preferred)
        {
            Rectangle game = CurrentGameBounds();
            Rectangle area = Screen.FromRectangle(game).WorkingArea;
            // 0 = 当前没有需要显示的提醒：压成 1px 透明窗口，不停止页面轮询，下一条提醒能立刻长出来。
            int maxH = Math.Min(180, Math.Max(44, area.Height - 24));
            int h = preferred <= 0 ? 1 : Math.Max(30, Math.Min(maxH, preferred));
            if (Height != h) Height = h;
            PositionOverlay();
        }

        private async void OnShownHandler(object sender, EventArgs e)
        {
            if (_initialized || IsDisposed || _closing) return;
            _initialized = true;
            try
            {
                await _webView.EnsureCoreWebView2Async(_env);
                if (IsDisposed || _closing) return;
                CoreWebView2Settings settings = _webView.CoreWebView2.Settings;
                settings.AreDefaultContextMenusEnabled = false;
                settings.AreDevToolsEnabled = false;
                settings.IsStatusBarEnabled = false;
                settings.IsZoomControlEnabled = true;
                _webView.CoreWebView2.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs ev)
                {
                    if (!MainForm.IsLocalUri(ev.Uri)) ev.Cancel = true;
                };
                _webView.CoreWebView2.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs ev)
                {
                    ev.Handled = true;
                };
                _webView.CoreWebView2.WebMessageReceived += OnOverlayMessage;
                _webView.Source = new Uri(_url);
            }
            catch (Exception ex)
            {
                if (_log != null) _log("overlay init failed: " + ex.Message);
            }
        }

        private void OnOverlayMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string message = null;
            try { message = e.TryGetWebMessageAsString(); } catch { }
            if (string.IsNullOrEmpty(message)) return;
            if (string.Equals(message, "overlay-ready", StringComparison.OrdinalIgnoreCase))
            {
                Action ready = Ready;
                if (ready != null) { try { ready(); } catch { } }
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            _closing = true;
            try
            {
                if (_webView != null)
                {
                    _webView.Dispose();
                    _webView = null;
                }
            }
            catch { }
            base.OnFormClosing(e);
        }
    }

    internal sealed class ShopOverlayForm : Form
    {
        private readonly CoreWebView2Environment _env;
        private readonly string _url;
        private readonly Action<string> _log;
        private WebView2 _webView;
        private bool _initialized;
        private bool _closing;

        internal ShopOverlayForm(CoreWebView2Environment env, string url, Action<string> log)
        {
            _env = env;
            _url = url;
            _log = log;
            Text = "LOL Coach · 装备推荐";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            MinimizeBox = false;
            MaximizeBox = false;
            ControlBox = false;
            Width = 300;
            Height = 96;
            BackColor = Color.FromArgb(8, 13, 22);
            try { Font = new Font("Microsoft YaHei UI", 9F, FontStyle.Regular, GraphicsUnit.Point); } catch { }

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.Margin = new Padding(0);
            _webView.DefaultBackgroundColor = Color.FromArgb(8, 13, 22);
            Controls.Add(_webView);
            Shown += OnShownHandler;
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                // 置顶但点击穿透：推荐窗盖在商店画面右上方，不抢鼠标和键盘。
                cp.ExStyle |= 0x00000020 | 0x00000080 | 0x08000000 | 0x00080000;
                return cp;
            }
        }

        internal void ShowShopWindow()
        {
            if (_closing) return;
            PositionShop();
            if (!Visible) Show();
            TopMost = true;
            PositionShop();
        }

        internal void HideShopWindow()
        {
            if (Visible) Hide();
        }

        private void PositionShop()
        {
            Rectangle game = GameOverlayForm.CurrentGameBounds();
            Rectangle area = Screen.FromRectangle(game).WorkingArea;
            int left = game.Right - Width - 16;
            if (left + Width > area.Right - 8) left = area.Right - Width - 8;
            if (left < area.Left + 8) left = area.Left + 8;
            int top = game.Top + 16;
            if (top + Height > area.Bottom - 8) top = Math.Max(area.Top + 8, area.Bottom - Height - 8);
            if (top < area.Top + 8) top = area.Top + 8;
            Location = new Point(left, top);
        }

        private void ApplyPreferredHeight(int preferred)
        {
            Rectangle area = Screen.FromRectangle(GameOverlayForm.CurrentGameBounds()).WorkingArea;
            int max = Math.Max(180, area.Height - 40);
            int h = preferred <= 0 ? 1 : Math.Max(64, Math.Min(max, preferred));
            if (Height != h) Height = h;
            PositionShop();
        }

        internal void PostShopOpen(bool shopOpen)
        {
            if (_webView == null || _webView.CoreWebView2 == null) return;
            try { _webView.CoreWebView2.PostWebMessageAsString("shop-open:" + (shopOpen ? "1" : "0")); }
            catch { }
        }

        private async void OnShownHandler(object sender, EventArgs e)
        {
            if (_initialized || IsDisposed || _closing) return;
            _initialized = true;
            try
            {
                await _webView.EnsureCoreWebView2Async(_env);
                if (IsDisposed || _closing) return;
                CoreWebView2Settings settings = _webView.CoreWebView2.Settings;
                settings.AreDefaultContextMenusEnabled = false;
                settings.AreDevToolsEnabled = false;
                settings.IsStatusBarEnabled = false;
                settings.IsZoomControlEnabled = true;
                _webView.CoreWebView2.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs ev)
                {
                    if (!MainForm.IsLocalUri(ev.Uri)) ev.Cancel = true;
                };
                _webView.CoreWebView2.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs ev)
                {
                    ev.Handled = true;
                };
                _webView.CoreWebView2.WebMessageReceived += OnShopMessage;
                _webView.Source = new Uri(_url);
            }
            catch (Exception ex)
            {
                if (_log != null) _log("shop init failed: " + ex.Message);
            }
        }

        private void OnShopMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string message = null;
            try { message = e.TryGetWebMessageAsString(); } catch { }
            if (string.IsNullOrEmpty(message)) return;
            if (message.StartsWith("shop-size:", StringComparison.OrdinalIgnoreCase))
            {
                int h;
                if (int.TryParse(message.Substring("shop-size:".Length), out h)) ApplyPreferredHeight(h);
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            _closing = true;
            try
            {
                if (_webView != null)
                {
                    _webView.Dispose();
                    _webView = null;
                }
            }
            catch { }
            base.OnFormClosing(e);
        }
    }

    internal sealed class MiniHudForm : Form
    {
        private readonly CoreWebView2Environment _env;
        private readonly string _url;
        private WebView2 _webView;
        private bool _initialized;

        internal MiniHudForm(CoreWebView2Environment env, string url)
        {
            _env = env;
            _url = url;
            Text = "LOL Coach · 置顶小窗";
            StartPosition = FormStartPosition.Manual;
            Width = 408;
            Height = 664;
            MinimumSize = new Size(330, 400);
            TopMost = true;
            ShowInTaskbar = false;
            MinimizeBox = false;
            MaximizeBox = false;
            HelpButton = false;
            FormBorderStyle = FormBorderStyle.SizableToolWindow;
            BackColor = Color.FromArgb(8, 13, 22);
            Font = new Font("Microsoft YaHei UI", 9F, FontStyle.Regular, GraphicsUnit.Point);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            Location = new Point(Math.Max(wa.Left, wa.Right - Width - 24), Math.Max(wa.Top, wa.Top + 24));

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.FromArgb(8, 13, 22);
            Controls.Add(_webView);
            Shown += OnShownHandler;
        }

        private async void OnShownHandler(object sender, EventArgs e)
        {
            if (_initialized || IsDisposed) return;
            _initialized = true;
            try
            {
                await _webView.EnsureCoreWebView2Async(_env);
                if (IsDisposed) return;
                CoreWebView2Settings settings = _webView.CoreWebView2.Settings;
                settings.AreDefaultContextMenusEnabled = false;
                settings.AreDevToolsEnabled = false;
                settings.IsStatusBarEnabled = false;
                settings.IsZoomControlEnabled = true;
                _webView.CoreWebView2.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs ev)
                {
                    if (!MainForm.IsLocalUri(ev.Uri)) ev.Cancel = true;
                };
                _webView.Source = new Uri(_url);
            }
            catch (Exception ex)
            {
                if (!IsDisposed && !Disposing)
                {
                    MessageBox.Show(
                        this,
                        "置顶小窗打开失败：\n\n" + ex.Message,
                        "LOL Coach", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    try { Close(); } catch { }
                }
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            try
            {
                if (_webView != null)
                {
                    _webView.Dispose();
                    _webView = null;
                }
            }
            catch { }
            base.OnFormClosing(e);
        }
    }

    internal sealed class BpCoachForm : Form
    {
        private readonly CoreWebView2Environment _env;
        private readonly string _url;
        private WebView2 _webView;
        private bool _initialized;
        private System.Windows.Forms.Timer _anchorTimer;
        private int _contentHeight;

        internal BpCoachForm(CoreWebView2Environment env, string url)
        {
            _env = env;
            _url = url;
            Text = "LOL Coach · BP 实时教练";
            StartPosition = FormStartPosition.Manual;
            // 贴客户端左缘的窄浮窗：宽度按客户端左侧空位适配（1080p 常见 280px），高度跟随客户端。
            Width = 280;
            Height = 720;
            MinimumSize = new Size(260, 160);
            TopMost = true;
            ShowInTaskbar = false;
            MinimizeBox = false;
            MaximizeBox = false;
            HelpButton = false;
            FormBorderStyle = FormBorderStyle.None;
            BackColor = Color.FromArgb(4, 22, 43);
            Font = new Font("Microsoft YaHei UI", 9F, FontStyle.Regular, GraphicsUnit.Point);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            Location = new Point(wa.Left + Math.Max(0, (wa.Width - Width) / 2), wa.Top + Math.Max(0, (wa.Height - Height) / 2));

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.Transparent;
            Controls.Add(_webView);
            _anchorTimer = new System.Windows.Forms.Timer();
            _anchorTimer.Interval = 300;
            _anchorTimer.Tick += delegate { SnapToLeagueClient(); };
            Shown += OnShownHandler;
        }

        /// <summary>
        /// 选中 BP 时把窄浮窗吸附到 LeagueClientUx 的左侧，顶部/高度跟随客户端。
        /// 找不到客户端（例如窗口刚消失）时保持原位；不读取任何游戏数据。
        /// </summary>
        private void SnapToLeagueClient()
        {
            if (IsDisposed || !IsHandleCreated || WindowState != FormWindowState.Normal) return;
            Rectangle client;
            if (NativeMethods.TryFindLeagueClient(out client) == IntPtr.Zero) return;
            Screen screen = Screen.FromRectangle(client);
            Rectangle wa = screen.WorkingArea;
            int gap = client.Left - wa.Left;
            // 常见 1920×1080 居中 1280×720 客户端：左侧空位 320，浮窗 280；否则保留至少 260。
            // 高度适配页面内容：页面通过 bp-window-height:<CSS 像素> 消息回报自然高度；未回报前先跟随客户端高度。
            int width = Math.Min(280, Math.Max(260, gap - 8));
            int x = client.Left - width - 8;
            if (x < wa.Left) x = wa.Left;
            int top = Math.Max(wa.Top, client.Top);
            int maxHeight = Math.Max(160, wa.Bottom - top);
            int desired = _contentHeight > 0 ? (int)Math.Round(_contentHeight * DeviceDpi / 96.0) : client.Height;
            int height = Math.Min(maxHeight, Math.Max(160, desired));
            Rectangle target = new Rectangle(x, top, width, height);
            if (Bounds != target) Bounds = target;
        }

        private async void OnShownHandler(object sender, EventArgs e)
        {
            if (_initialized || IsDisposed) return;
            _initialized = true;
            try
            {
                SnapToLeagueClient();
                if (_anchorTimer != null) _anchorTimer.Start();
                NativeMethods.ApplyGlassBackdrop(this, 0xE6EDF6FA);
                await _webView.EnsureCoreWebView2Async(_env);
                if (IsDisposed) return;
                CoreWebView2Settings settings = _webView.CoreWebView2.Settings;
                settings.AreDefaultContextMenusEnabled = false;
                settings.AreDevToolsEnabled = false;
                settings.IsStatusBarEnabled = false;
                settings.IsZoomControlEnabled = true;
                try
                {
                    await _webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                        "(function(){function g(){try{document.documentElement.classList.add('glass-window');}catch(e){}}if(document.documentElement)g();else document.addEventListener('DOMContentLoaded',g,{once:true});})();");
                }
                catch { }
                _webView.CoreWebView2.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs ev)
                {
                    if (!ev.IsSuccess) return;
                    try { _webView.CoreWebView2.ExecuteScriptAsync("try{document.documentElement.classList.add('glass-window');}catch(e){}"); } catch { }
                };
                _webView.CoreWebView2.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs ev)
                {
                    if (!MainForm.IsLocalUri(ev.Uri)) ev.Cancel = true;
                };
                _webView.CoreWebView2.WebMessageReceived += delegate(object s, CoreWebView2WebMessageReceivedEventArgs ev)
                {
                    string message = null;
                    try { message = ev.TryGetWebMessageAsString(); } catch { }
                    if (message == "bp-window-close")
                    {
                        try { Close(); } catch { }
                    }
                    else if (message != null && message.StartsWith("bp-window-height:"))
                    {
                        int reported;
                        if (int.TryParse(message.Substring("bp-window-height:".Length), out reported) && reported > 0)
                        {
                            if (_contentHeight != reported)
                            {
                                _contentHeight = reported;
                                try { SnapToLeagueClient(); } catch { }
                            }
                        }
                    }
                };
                _webView.Source = new Uri(_url);
            }
            catch (Exception ex)
            {
                if (!IsDisposed && !Disposing)
                {
                    MessageBox.Show(
                        this,
                        "BP 实时教练窗口打开失败：\n\n" + ex.Message,
                        "LOL Coach", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    try { Close(); } catch { }
                }
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            try
            {
                if (_anchorTimer != null)
                {
                    _anchorTimer.Stop();
                    _anchorTimer.Dispose();
                    _anchorTimer = null;
                }
                if (_webView != null)
                {
                    _webView.Dispose();
                    _webView = null;
                }
            }
            catch { }
            base.OnFormClosing(e);
        }
    }

}
