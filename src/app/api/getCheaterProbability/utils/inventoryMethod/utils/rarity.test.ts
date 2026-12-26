import { SteamItem } from '@/@types/steamItemType';
import { getItemRarity } from './rarity';

describe('getItemRarity', () => {
  it('classifies known CS2 rarities accurately', () => {
    expect(getItemRarity({ type: 'Contraband Rifle' } as SteamItem)).toBe(
      'Gold',
    );
    expect(getItemRarity({ type: 'Exceedingly Rare Knife' } as SteamItem)).toBe(
      'Gold',
    );
    expect(getItemRarity({ type: 'Covert Rifle' } as SteamItem)).toBe('Red');
    expect(getItemRarity({ type: 'Classified Pistol' } as SteamItem)).toBe(
      'Pink',
    );
    expect(getItemRarity({ type: 'Restricted SMG' } as SteamItem)).toBe(
      'Purple',
    );
    expect(getItemRarity({ type: 'Mil-Spec Grade Pistol' } as SteamItem)).toBe(
      'Blue',
    );
    expect(getItemRarity({ type: 'Consumer Grade Shotgun' } as SteamItem)).toBe(
      'Gray',
    );
    expect(getItemRarity({ type: 'Base Grade Container' } as SteamItem)).toBe(
      'Other',
    );
  });

  it('returns Other safely when item or item.type is missing or non-string', () => {
    expect(getItemRarity({} as SteamItem)).toBe('Other');
    expect(getItemRarity({ type: null } as unknown as SteamItem)).toBe('Other');
    expect(getItemRarity({ type: 123 } as unknown as SteamItem)).toBe('Other');
    expect(getItemRarity(undefined as unknown as SteamItem)).toBe('Other');
  });
});
