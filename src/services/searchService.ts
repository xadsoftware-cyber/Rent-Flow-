/**
 * Global search service querying accessible buildings and units within the
 * active tenant scope.
 */
import type { Building, Unit, User } from '@/src/domain/types';
import { buildingService } from './buildingService';
import { can } from './permissionService';
import { unitService } from './unitService';

export interface GlobalSearchResults {
  buildings: Building[];
  units: Array<{ unit: Unit; buildingName: string }>;
}

export const searchService = {
  search(actor: User, query: string): GlobalSearchResults {
    const q = query.trim().toLowerCase();
    if (!q || !can(actor, 'view', 'building')) {
      return { buildings: [], units: [] };
    }

    const buildings = buildingService.listBuildings(actor, true);
    const buildingMap = new Map(buildings.map((b) => [b.id, b.name]));

    const matchedBuildings = buildings
      .filter(
        (b) =>
          b.name.toLowerCase().includes(q) ||
          b.city.toLowerCase().includes(q) ||
          b.address.toLowerCase().includes(q)
      )
      .slice(0, 5);

    const units = unitService.listUnits(actor);
    const matchedUnits = units
      .filter((u) => {
        const bName = buildingMap.get(u.buildingId) ?? '';
        return (
          u.unitNumber.toLowerCase().includes(q) ||
          u.type.toLowerCase().includes(q) ||
          bName.toLowerCase().includes(q)
        );
      })
      .slice(0, 6)
      .map((unit) => ({
        unit,
        buildingName: buildingMap.get(unit.buildingId) ?? 'Building',
      }));

    return {
      buildings: matchedBuildings,
      units: matchedUnits,
    };
  },
};
