param([string[]]$Names = @("crystal", "axiom"))

$all = Get-CimInstance Win32_Process
$memory = @{}
Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object {
    $memory[[int]$_.IDProcess] = [double]$_.WorkingSetPrivate
}

foreach ($name in $Names) {
    $queue = @($all | Where-Object { $_.Name -eq "$name.exe" } | ForEach-Object { [int]$_.ProcessId })
    if ($queue.Count -eq 0) {
        Write-Host "${name}: не запущен"
        continue
    }
    $seen = @{}
    while ($queue.Count -gt 0) {
        $id = $queue[0]
        $queue = @($queue | Select-Object -Skip 1)
        if ($seen.ContainsKey($id)) { continue }
        $seen[$id] = $true
        $queue += @($all | Where-Object { $_.ParentProcessId -eq $id } | ForEach-Object { [int]$_.ProcessId })
    }
    $sum = 0
    foreach ($id in $seen.Keys) { $sum += $memory[$id] }
    Write-Host ("{0}: {1:N0} МБ, процессов {2}" -f $name, ($sum / 1MB), $seen.Count)
}
