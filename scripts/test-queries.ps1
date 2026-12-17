# Asks for the Notion token (hidden input), keeps it only in this process's
# memory, and runs the query test. Nothing is written to disk.
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
$secure = Read-Host 'Paste your Notion integration secret' -AsSecureString
$env:NOTION_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
try { node "$PSScriptRoot\test-queries.js" } finally { Remove-Item Env:NOTION_TOKEN }
