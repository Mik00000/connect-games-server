function normalizePermissions(input) {
    return {
        canPlay: input.canPlay ?? false,
        canChat: input.canChat ?? false,
        canUndo: input.canUndo ?? false,
        canRedo: input.canRedo ?? false,
        canKickPlayers: input.canKickPlayers ?? false,
        canChangeSettings: input.canChangeSettings ?? false,
        canTransferAdmin: input.canTransferAdmin ?? false,
        canViewGameState: input.canViewGameState ?? false,
        canSpectate: input.canSpectate ?? false,
        canStartGame: input.canStartGame ?? false,
    };
}
export class RoleManager {
    // Базові ролі за замовчуванням з покращеними дозволами
    static getDefaultRolePermissions() {
        const roles = new Map();
        // Адміністратор - повні права
        roles.set("admin", {
            canPlay: true,
            canChat: true,
            canUndo: true,
            canRedo: true,
            canKickPlayers: true,
            canChangeSettings: true,
            canTransferAdmin: true,
            canViewGameState: true,
            canSpectate: true,
            canStartGame: true,
        });
        // Гравець - основні ігрові права
        roles.set("player", {
            canPlay: true,
            canChat: true,
            canUndo: true,
            canRedo: true,
            canKickPlayers: false,
            canChangeSettings: false,
            canTransferAdmin: false,
            canViewGameState: true,
            canSpectate: false,
            canStartGame: false,
        });
        // Спостерігач - тільки перегляд та чат
        roles.set("spectator", {
            canPlay: false,
            canChat: true,
            canUndo: false,
            canRedo: false,
            canKickPlayers: false,
            canChangeSettings: false,
            canTransferAdmin: false,
            canViewGameState: true,
            canSpectate: true,
            canStartGame: false,
        });
        return roles;
    }
    static hasPermission(rolePermissions, role, permission) {
        const permissions = rolePermissions.get(role);
        if (!permissions) {
            return false;
        }
        return permissions[permission] === true;
    }
    static updateRolePermissions(rolePermissions, role, updates) {
        const currentPermissions = rolePermissions.get(role);
        if (currentPermissions) {
            rolePermissions.set(role, normalizePermissions({ ...currentPermissions, ...updates }));
        }
        else {
            // Створюємо нову роль з базовими правами спостерігача + оновлення
            const basePermissions = this.getDefaultRolePermissions().get("spectator");
            rolePermissions.set(role, normalizePermissions({ ...basePermissions, ...updates }));
        }
    }
    static addCustomRole(rolePermissions, roleName, permissions) {
        rolePermissions.set(roleName, permissions);
    }
    static removeRole(rolePermissions, roleName) {
        // Не дозволяємо видаляти базові ролі
        if (["admin", "player", "spectator"].includes(roleName)) {
            return false;
        }
        return rolePermissions.delete(roleName);
    }
    static serializeRolePermissions(rolePermissions) {
        const result = {};
        for (const [role, permissions] of rolePermissions.entries()) {
            result[role] = permissions;
        }
        return result;
    }
    static deserializeRolePermissions(data) {
        const result = new Map();
        for (const [role, permissions] of Object.entries(data)) {
            result.set(role, permissions);
        }
        return result;
    }
}
