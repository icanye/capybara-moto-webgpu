#!/usr/bin/env bash
set -euo pipefail

REPO_NAME="${1:-capybara-moto-webgpu}"
VISIBILITY="${2:-public}"

echo "==> 初始化本地 Git 仓库..."
if [ ! -d ".git" ]; then
  git init -b main
fi

git add -A
if ! git diff --cached --quiet; then
  git commit -m "feat: initial WebGPU 3D capybara-moto-webgpu v2.0 release"
fi

if command -v gh >/dev/null 2>&1; then
  echo "==> 使用 GitHub CLI 创建远程仓库 (${REPO_NAME}, ${VISIBILITY})..."
  gh repo create "${REPO_NAME}" --"${VISIBILITY}" --source=. --remote=origin --push
  echo "==> 推送完成！请在仓库 Settings -> Pages 中将 Source 设为 GitHub Actions。"
else
  echo "未检测到 GitHub CLI (gh)。请先手动创建 GitHub 仓库后执行："
  echo "  git remote add origin https://github.com/<你的用户名>/${REPO_NAME}.git"
  echo "  git push -u origin main"
fi
