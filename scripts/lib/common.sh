# 几个脚本公用的：仓库在哪儿、怎么报错、产品叫什么。用法：source "$(dirname "$0")/lib/common.sh"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

die() { echo "$*" >&2; exit 1; }

# 产品的名字、标识、版本只写在 packaging/product.json。
#   product name      product bundleIds.app
product() { /usr/bin/plutil -extract "$1" raw -o - "$ROOT/packaging/product.json" 2>/dev/null || die "packaging/product.json 里没有 $1"; }

# packaging/node.lock 里的一项：version、file、sha256
node_lock() { sed -n "s/^$1=//p" "$ROOT/packaging/node.lock"; }

# 主机至少要哪一版 Node：它用的 RegExp.escape 从 24.0 起有，tls.setDefaultCACertificates 从 24.5 起有（host/core/net.mjs）
NODE_MINIMUM=24.5
# node_is_enough <版本号>
node_is_enough() { printf '%s\n' "$NODE_MINIMUM" "$1" | sort -V -C; }
# need_node <Node>：太旧就当场说清楚，不然主机只会报一句看不懂的错
need_node() { local has; has="$("$1" -p process.versions.node)"; node_is_enough "$has" || die "这个 Node 太旧（${has}），主机载不进来。要 ${NODE_MINIMUM} 以上。"; }

# scripts/fetch-node.sh 把锁定的那一版 Node 放在这里（bin/node 和 LICENSE）
fetched_node() { echo "$ROOT/app/.build/node/$(node_lock version)"; }

# 这个应用（或者这个目录）里有没有程序正开着。路径按原样比，不当正则：访达给重名的起名叫“Hammock (1).app”。
# 语言环境写明是 UTF-8 的，不然 ps 把中文写成一串 M-e。
app_is_open() {
  local running
  while IFS= read -r running; do if [[ "$running" == "$1"/* ]]; then return 0; fi; done < <(LC_ALL=en_US.UTF-8 ps -Axww -o comm=)
  return 1
}

# 跑仓库里的 Node 脚本。打包时用的是要装进包里的那一份
run_node() { "${HAMMOCK_NODE:-node}" "$@"; }
