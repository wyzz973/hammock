/**
 * 只许操作名单里的应用。设置里的 allowedApps 是一个数组时，只动得了名单里的（照包标识，挡在驱动那边），空的就什么都不许动；
 * 不是数组（缺省）时没有这道限制。
 *
 * 给在真的桌面上测的时候用：被测的只该碰当前任务的那一个应用。什么都放行的话，模型会把窗口标题里的词当成应用名，
 * 打开用户正在用的别的应用、读它的界面（真机上出过，见 docs/dev/README.md“在真实桌面上测”）。
 */
export const hasAppAllowlist = (settings) => Array.isArray(settings?.allowedApps)
