param(
    [string]$RepoName = "capybara-moto-webgpu",
    [ValidateSet("public", "private")]
    [string]$Visibility = "public"
)

$ErrorActionPreference = "Stop"

Write-Host "==> 初始化本地 Git 仓库..." -ForegroundColor Cyan
if (-not (Test-Path ".git")) {
    git init -b main
}

git add -A
$status = git status --porcelain
if ($status) {
    git commit -m "feat: initial WebGPU 3D capybara-moto-webgpu v2.0 release"
}

if (Get-Command gh -ErrorAction SilentlyContinue) {
    Write-Host "==> 使用 GitHub CLI 创建远程仓库 ($RepoName, $Visibility)..." -ForegroundColor Cyan
    gh repo create $RepoName --$Visibility --source=. --remote=origin --push
    Write-Host "==> 推送完成！请在仓库 Settings -> Pages 中将 Source 设为 GitHub Actions。" -ForegroundColor Green
} else {
    Write-Host "未检测到 GitHub CLI (gh)。请先手动创建 GitHub 仓库后执行：" -ForegroundColor Yellow
    Write-Host "  git remote add origin https://github.com/<你的用户名>/$RepoName.git"
    Write-Host "  git push -u origin main"
}
