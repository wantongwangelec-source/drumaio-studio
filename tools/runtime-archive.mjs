// 解压 uv 官方发行包（Windows 为 .zip，其余平台为 .tar.gz）。
// 统一用系统自带的 tar（Windows 10 1803+ 内置 bsdtar，原生支持 zip），
// 不使用 PowerShell Expand-Archive：它依赖 Microsoft.PowerShell.Archive 模块，
// 在部分 CI runner 镜像上会因程序集加载失败而静默不产出文件。
import { execFileSync } from 'node:child_process';

export function extractRuntimeArchive(archive, destination) {
  execFileSync('tar', ['-xf', archive, '-C', destination], { windowsHide: true });
}
