# Motocomfort Pricelist Native Messaging Host
# Reads local/UNC files for Chrome extension (stdin/stdout JSON)

$InputEncoding = [Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Write-Response($obj) {
    $json = $obj | ConvertTo-Json -Compress -Depth 5
    [Console]::Out.WriteLine($json)
}

function Read-Request() {
    $line = [Console]::In.ReadLine()
    if ([string]::IsNullOrWhiteSpace($line)) {
        return $null
    }
    return $line | ConvertFrom-Json
}

function Get-SafePath([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) {
        throw "Path is empty"
    }
    $resolved = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)
    return $resolved
}

while ($true) {
    $request = Read-Request
    if ($null -eq $request) {
        break
    }

    try {
        $action = [string]$request.action

        if ($action -eq "ping") {
            Write-Response @{ ok = $true; version = "1.0.0" }
            continue
        }

        if ($action -eq "read_file") {
            $path = Get-SafePath ([string]$request.path)
            if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
                throw "File not found: $path"
            }

            $item = Get-Item -LiteralPath $path
            $bytes = [System.IO.File]::ReadAllBytes($path)
            $base64 = [Convert]::ToBase64String($bytes)

            Write-Response @{
                ok = $true
                name = $item.Name
                base64 = $base64
                mtime = $item.LastWriteTimeUtc.ToString("o")
            }
            continue
        }

        throw "Unknown action: $action"
    }
    catch {
        Write-Response @{
            ok = $false
            error = $_.Exception.Message
        }
    }
}
