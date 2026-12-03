// Menus through the official Zotero.MenuManager (Zotero 8+). Returns the registered menu IDs.
import { ADDON_ID } from './constants.js';
import { canCreateProject } from './lib/eligibility.js';

export function registerMenus(addon) {
	const ids = [];
	const itemMenu = Zotero.MenuManager.registerMenu({
		menuID: 'cite-check-item-menu',
		pluginID: ADDON_ID,
		target: 'main/library/item',
		menus: [
			{
				menuType: 'menuitem',
				l10nID: 'cite-check-menu-new-project',
				icon: addon.rootURI + 'icon.svg',
				onShowing: (event, context) => {
					context.setVisible(canCreateProject(context.items || []));
				},
				onCommand: (event, context) => {
					const item = (context.items || [])[0];
					if (item) addon.createProject(item);
				},
			},
		],
	});
	if (itemMenu) ids.push(itemMenu);
	return ids;
}
