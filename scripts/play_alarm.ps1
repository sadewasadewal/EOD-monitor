param(
  [Parameter(Mandatory = $true)]
  [string]$AudioFile
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore

$player = New-Object System.Windows.Media.MediaPlayer
$player.Volume = 0.5
$player.add_MediaOpened({
  $player.Play()
})
$player.add_MediaEnded({
  $player.Position = [TimeSpan]::Zero
  $player.Play()
})
$player.add_MediaFailed({
  param($sender, $eventArgs)
  [Console]::Error.WriteLine($eventArgs.ErrorException.Message)
  [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown()
})
$player.Open([Uri]::new((Resolve-Path -LiteralPath $AudioFile).Path))
[System.Windows.Threading.Dispatcher]::Run()
exit 1
