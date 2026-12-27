import { permissionGuideParams, permissionPage, systemVersion } from '../native/permissions.mjs'

/**
 * 系统权限。client 是主机自己一直开着的那条驱动连接：引导跟着要它的连接走，连接断了就收起来，不能用会话的。
 * @param {import('../native/native-helper.mjs').NativeHelperClient} client
 * @param {[number, number]} [system]   系统版本
 */
export function createPermissions(client, system = systemVersion()) {
  return {
    /**
     * 打开系统设置里给这项权限的那一页，旁边带一张引导，教他把应用拖进列表（helper 画的）；那一页不收拖动的，只打开。
     * 会弹窗口，所以只在用户点了胶囊“还没有权限”卡片上的“打开系统设置”时调用。
     */
    guide: (permission) => (permissionPage(permission, system).takesDrops
      ? client.request('requestPermission', permissionGuideParams('requestPermission', permission), { timeoutMs: 15_000 })
      : client.request('openPermissionSettings', permissionGuideParams('openPermissionSettings', permission), { timeoutMs: 10_000 })),
  }
}
