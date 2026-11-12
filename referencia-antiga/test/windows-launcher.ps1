# Executado pelo Windows PowerShell 5.1, sem Pester nem mudancas globais.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\..\scripts\iniciar-windows.ps1" -LibraryOnly
$realRoot = $projectRoot
$realNode = (Get-Command node.exe).Source
$savedPath = $env:Path
$savedNpm = $env:ATLAS_NPM_CLI
$fixture = Join-Path ([IO.Path]::GetTempPath()) ('Stream Hub acentuacao-' + [guid]::NewGuid().ToString('N'))
$fixture = $fixture.Replace('acentuacao', ('acentua' + [char]0xE7 + [char]0xE3 + 'o'))
[void](New-Item -ItemType Directory -Path $fixture)
$originalInvoke = ${function:Invoke-RuntimeCommand}
$originalCandidates = ${function:Get-NodeCandidates}
$originalAsk = ${function:Ask-YesNo}
$originalFind = ${function:Find-WorkingNode}
$originalTest = ${function:Test-NodeRuntime}
$originalInstall = ${function:Install-PortableNode}
$count = 0
function Assert($Condition, $Message) { if (-not $Condition) { throw "FALHOU: $Message" }; $script:count++; Write-Host "OK: $Message" }
try {
    $minimum = Get-MinimumNode
    Assert ($minimum -eq [version]'22.10.0') 'minimo obtido do package.json'
    $result = Invoke-RuntimeCommand $realNode @('-e', 'console.error("stderr normal"); process.exit(7)')
    Assert ($result.Code -eq 7 -and $result.Error -eq 'stderr normal') 'stderr e exit 7 preservados no PS 5.1'
    $probe = Join-Path $fixture 'argumentos com espacos.js'
    [IO.File]::WriteAllText($probe, 'console.log(JSON.stringify(process.argv.slice(2)))')
    $result = Invoke-RuntimeCommand $realNode @($probe, 'fim\', 'aspas"internas', $fixture)
    $argsRead = $result.Output | ConvertFrom-Json
    Assert ($result.Code -eq 0 -and $argsRead[0] -eq 'fim\' -and $argsRead[1] -eq 'aspas"internas' -and $argsRead[2] -eq $fixture) 'argumentos absolutos com espacos, acentos, aspas e barras'
    $zipSource = Join-Path $fixture 'zip-source'
    [void](New-Item -ItemType Directory -Path $zipSource)
    [IO.File]::WriteAllText((Join-Path $zipSource 'conteudo.txt'), 'verificado')
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zipPath = Join-Path $fixture 'teste.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($zipSource, $zipPath)
    Expand-NodeArchive $zipPath (Join-Path $fixture 'extraido')
    Assert (([IO.File]::ReadAllText((Join-Path $fixture 'extraido\conteudo.txt'))) -eq 'verificado') 'extrator ZIP real em pasta com acentos'
    $runtime = Test-NodeRuntime $realNode $minimum
    Assert ($null -ne $runtime) 'Node e npm reais executados'
    function Get-NodeCandidates { Join-Path $fixture 'ausente.exe' }
    Assert ($null -eq (Find-WorkingNode $minimum)) 'runtime ausente'
    function Get-NodeCandidates { $realNode }
    $env:Path = "$env:SystemRoot\System32"
    Assert ($null -ne (Find-WorkingNode $minimum)) 'Node fora do PATH da janela, caminho conhecido absoluto'
    $env:Path = $savedPath
    function Invoke-RuntimeCommand { [pscustomobject]@{ Code = 0; Output = 'v20.19.0'; Error = '' } }
    Assert ($null -eq (Test-NodeRuntime $realNode $minimum)) 'Node antigo rejeitado'
    function Invoke-RuntimeCommand { [pscustomobject]@{Code=0;Output='v24.22.1';Error=''} }
    Assert ($null -eq (Test-NodeRuntime (Join-Path $fixture 'node.exe') $minimum)) 'npm ausente identificado separadamente'
    function Invoke-RuntimeCommand($Executable, $Arguments) {
        if ($Arguments[0] -eq '--version') { return [pscustomobject]@{ Code = 0; Output = 'v24.22.1'; Error = '' } }
        [pscustomobject]@{ Code = 9; Output = ''; Error = 'npm simulado quebrado' }
    }
    Assert ($null -eq (Test-NodeRuntime $realNode $minimum)) 'npm com falha nao vira Node ausente'
    function Invoke-RuntimeCommand { throw 'Acesso negado simulado' }
    Assert ($null -eq (Test-NodeRuntime $realNode $minimum)) 'falha de execucao/permissao diagnosticada'
    ${function:Invoke-RuntimeCommand} = $originalInvoke
    $projectRoot = $fixture
    Copy-Item -LiteralPath (Join-Path $realRoot 'package.json') -Destination $fixture
    $bootstrap = $probe
    function Find-WorkingNode { return $null }
    function Ask-YesNo { return $false }
    function Install-PortableNode { throw 'Nao deve baixar ao cancelar' }
    Assert ((Start-StreamHub) -eq 1) 'N cancela sem download'
    ${function:Install-PortableNode} = $originalInstall
    function Invoke-RestMethod { throw 'Download simulado indisponivel' }
    $message = ''
    try { Install-PortableNode $minimum } catch { $message = $_.Exception.Message }
    Assert ($message -like "*consultar versoes oficiais*Download simulado*") 'falha de rede identifica etapa e motivo'
    function Invoke-RestMethod {
        @([pscustomobject]@{version='v24.22.1';lts='Krypton';files=@('win-x64-zip','win-arm64-zip','win-x86-zip')})
    }
    $script:badHash = $true
    $script:downloads = 0
    function Invoke-WebRequest($Uri, $OutFile) {
        $script:downloads++
        if ($OutFile) { [IO.File]::WriteAllText($OutFile, 'pacote simulado'); return }
        $archive = Get-ChildItem -LiteralPath (Join-Path $projectRoot '.runtime') -Recurse -Filter '*.zip' | Select-Object -First 1
        $hash = Get-ArchiveSha256 $archive.FullName
        if ($script:badHash) { $hash = '0' * 64 }
        [pscustomobject]@{Content="$hash  $($archive.Name)`n"}
    }
    function Expand-NodeArchive($LiteralPath, $DestinationPath) {
        $folder = Join-Path $DestinationPath ([IO.Path]::GetFileNameWithoutExtension($LiteralPath))
        [void](New-Item -ItemType Directory -Path $folder)
        [IO.File]::WriteAllText((Join-Path $folder 'node.exe'), 'simulado')
    }
    function Test-NodeRuntime($Candidate, $Minimum) {
        if (-not (Test-Path -LiteralPath $Candidate)) { return $null }
        [pscustomobject]@{Node=$Candidate;Npm=(Join-Path (Split-Path $Candidate) 'npm-cli.js')}
    }
    $message = ''
    try { Install-PortableNode $minimum } catch { $message = $_.Exception.Message }
    Assert ($message -like '*validar SHA-256*recusado*') "checksum diferente bloqueia extracao: $message"
    $script:badHash = $false
    $runtime = Install-PortableNode $minimum
    Assert (Test-Path -LiteralPath $runtime.Node) 'preparacao portatil simulada e verificacao apos mover'
    ${function:Get-NodeCandidates} = $originalCandidates
    ${function:Find-WorkingNode} = $originalFind
    $before = $script:downloads
    Assert ($null -ne (Find-WorkingNode $minimum)) 'runtime local completo reutilizado'
    Assert ($before -eq $script:downloads) 'reuso sem novo download'
    function Find-WorkingNode { [pscustomobject]@{Node=$realNode;Npm=$runtime.Npm} }
    function Invoke-RuntimeCommand { [pscustomobject]@{ Code=3;Output='';Error='bootstrap simulado quebrado' } }
    function Ask-YesNo { throw 'Nao deve oferecer reinstalacao por erro no bootstrap' }
    $message = ''
    try { Start-StreamHub } catch { $message = $_.Exception.Message }
    Assert ($message -like '*Bootstrap falhou*saida 3*') 'bootstrap quebrado nao dispara reinstalacao'
    Write-Host "PASS: $count verificacoes Windows"
} finally {
    $env:Path = $savedPath
    $env:ATLAS_NPM_CLI = $savedNpm
    Set-Location -LiteralPath $realRoot
    $resolved = [IO.Path]::GetFullPath($fixture)
    $allowed = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
    if ($resolved.StartsWith($allowed, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path $resolved -Leaf) -like 'Stream Hub *') { Remove-Item -LiteralPath $resolved -Recurse -Force }
}
