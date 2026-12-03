import type { FurnitureCatalogEntry } from './types.js'

export function furniture(defaultName: string, baseW: number, baseH: number, salience: number | null, tags: string[],
  options: Partial<FurnitureCatalogEntry> = {}): FurnitureCatalogEntry {
  return { defaultName, baseW, baseH, salience, tags, placement: 'floor', viewFacing: 'toward', ...options }
}

export const EXTENDED_FURNITURE: Record<string, FurnitureCatalogEntry> = {
  gas_stove: furniture('煤气灶', 2, 1, 30, ['cook', 'kitchen_gear', 'appliance'], {
    placement: 'surface', modularGroup: 'kitchen_counter', modularRole: 'accessory', measureWord: '台',
  }),
  cookware_pot: furniture('锅具', 1, 1, 25, ['cook', 'kitchen_gear'], { placement: 'surface', measureWord: '口' }),
  cookware_set: furniture('锅具套组', 2, 1, 30, ['cook', 'kitchen_gear'], { placement: 'surface', measureWord: '套' }),
  knife_set: furniture('刀具套组', 1, 1, 25, ['cook', 'kitchen_gear'], { placement: 'surface', measureWord: '套' }),
  sink_kitchen: furniture('洗手台', 2, 1, 30, ['wash', 'kitchen_gear'], {
    placement: 'surface', modularGroup: 'kitchen_counter', modularRole: 'accessory', measureWord: '个',
  }),
  table_lamp: furniture('台灯', 1, 1, 30, ['light', 'cozy'], { placement: 'surface', measureWord: '盏' }),
  flower_bed: furniture('花圃', 2, 1, 45, ['cozy'], { modularGroup: 'flower_bed', modularRole: 'primary', measureWord: '个' }),
  washing_machine: furniture('洗衣机', 2, 2, 70, ['appliance', 'wash', 'noisy'], { measureWord: '台' }),
  wall_mirror: furniture('镜子', 2, 1, 35, ['cozy'], { placement: 'wall', measureWord: '面' }),
  chair_desk_small: furniture('办公椅', 1, 1, 45, ['sit', 'work'], {
    viewFacing: 'away', visualW: 1, visualH: 1, modularGroup: 'desk', modularRole: 'accessory', measureWord: '把',
  }),
  gaming_chair: furniture('电竞椅', 1, 1, 40, ['sit'], {
    viewFacing: 'away', modularGroup: 'desk', modularRole: 'accessory', measureWord: '把',
  }),
  gaming_chair_wide: furniture('电竞椅', 2, 1, 40, ['sit'], {
    viewFacing: 'away', visualW: 1, visualH: 1, modularGroup: 'desk', modularRole: 'accessory', measureWord: '把',
  }),
  books: furniture('书', 1, 1, 30, ['books'], { placement: 'surface', measureWord: '本' }),
  sofa_2seat: furniture('双人沙发', 3, 2, 80, ['sit', 'rest'], { viewFacing: 'away', modularGroup: 'sofa', modularRole: 'primary', measureWord: '张' }),
  sofa_chaise: furniture('沙发贵妃榻', 2, 3, 75, ['sit', 'rest'], { viewFacing: 'away', modularGroup: 'sofa', modularRole: 'accessory', measureWord: '个' }),
  coffee_table_small: furniture('茶几', 3, 2, 65, ['surface'], { measureWord: '张' }),
  standing_ac: furniture('立式柜机空调', 1, 1, 55, ['appliance', 'tall'], { measureWord: '台' }),
  piano: furniture('立式钢琴', 3, 2, 80, ['hobby', 'noisy'], { measureWord: '架' }),
  piano_big: furniture('三角钢琴', 4, 5, 90, ['hobby', 'noisy'], { measureWord: '架' }),
  dining_table_round: furniture('圆形餐桌', 3, 3, 75, ['surface'], { modularGroup: 'dining', modularRole: 'primary', measureWord: '张' }),
  bar_counter: furniture('吧台', 2, 1, 70, ['surface', 'drink'], { modularGroup: 'bar_counter', modularRole: 'primary', measureWord: '组' }),
  bar_stool: furniture('吧台椅', 1, 1, 35, ['sit', 'drink'], { viewFacing: 'away', modularGroup: 'bar_counter', modularRole: 'accessory', measureWord: '把' }),
  water_dispenser: furniture('饮水机', 1, 1, 40, ['appliance', 'drink'], { measureWord: '台' }),
  trash_bin: furniture('垃圾桶', 1, 1, 25, ['storage'], { measureWord: '个' }),
  oven_microwave: furniture('微波炉', 1, 1, 30, ['appliance', 'cook', 'kitchen_gear'], { placement: 'surface', measureWord: '台' }),
  rice_cooker: furniture('电饭煲', 1, 1, 25, ['appliance', 'cook', 'kitchen_gear'], { placement: 'surface', measureWord: '个' }),
  kettle: furniture('电热水壶', 1, 1, 25, ['appliance', 'drink', 'kitchen_gear'], { placement: 'surface', measureWord: '把' }),
  cutting_board: furniture('切菜板', 1, 1, 25, ['cook', 'kitchen_gear'], { placement: 'surface', measureWord: '块' }),
  range_hood: furniture('抽油烟机', 2, 1, 40, ['appliance', 'cook', 'kitchen_gear', 'noisy'], { placement: 'wall', measureWord: '台' }),
  bed_queen: furniture('标准双人床(1.5m)', 3, 4, 90, ['sleep', 'rest'], { measureWord: '张' }),
  tatami_bed: furniture('榻榻米床', 3, 4, 85, ['sleep', 'rest', 'storage'], { measureWord: '张' }),
  bunk_bed: furniture('上下铺床', 3, 4, 85, ['sleep', 'rest', 'tall'], { measureWord: '张' }),
  nightstand: furniture('床头柜', 1, 1, 45, ['surface', 'storage'], { measureWord: '个' }),
  vanity_table: furniture('梳妆台', 2, 1, 65, ['surface', 'storage', 'cozy'], { measureWord: '张' }),
  bathtub: furniture('浴缸', 4, 2, 80, ['wash', 'rest'], { measureWord: '个' }),
  laundry_basket: furniture('脏衣篓', 1, 1, 30, ['storage', 'wash'], { measureWord: '个' }),
  desk_large: furniture('大书桌', 3, 2, 80, ['work', 'study', 'surface'], {
    modularGroup: 'desk', modularRole: 'primary', measureWord: '张',
  }),
  bookshelf_wide: furniture('整墙书柜', 4, 1, 75, ['books', 'storage', 'hobby', 'tall'], { measureWord: '组' }),
  desktop_pc: furniture('台式电脑', 2, 1, 50, ['work', 'hobby', 'appliance'], {
    placement: 'surface', modularGroup: 'desk', modularRole: 'accessory', measureWord: '台',
  }),
  laptop: furniture('笔记本电脑', 1, 1, 30, ['work', 'study', 'appliance'], {
    placement: 'surface', modularGroup: 'desk', modularRole: 'accessory', measureWord: '台',
  }),
  book_stack: furniture('桌面书立', 1, 1, 25, ['books', 'study'], { placement: 'surface', measureWord: '摞' }),
  drying_rack: furniture('落地晾衣架', 3, 1, 60, ['wash', 'tall'], { measureWord: '个' }),
  lounge_chair: furniture('阳台躺椅', 2, 3, 65, ['sit', 'rest', 'cozy'], { viewFacing: 'away', measureWord: '把' }),
  balcony_tea_table: furniture('休闲小圆桌', 1, 1, 45, ['surface', 'drink', 'cozy'], { measureWord: '张' }),
  flower_stand: furniture('多层花架', 2, 1, 50, ['cozy', 'tall'], { modularGroup: 'flower_stand', modularRole: 'primary', measureWord: '个' }),
  mop_sink: furniture('拖把池', 1, 1, 50, ['wash'], { measureWord: '个' }),
  water_heater: furniture('燃气热水器', 1, 1, 35, ['appliance', 'wash'], { placement: 'wall', measureWord: '台' }),
  cat_tree: furniture('猫爬架', 2, 1, 55, ['pet', 'tall', 'cozy'], { measureWord: '座' }),
  pet_bed: furniture('宠物窝', 1, 1, 35, ['pet', 'rest', 'cozy'], { measureWord: '个' }),
  wall_clock: furniture('挂钟', 1, 1, 25, ['cozy'], { placement: 'wall', measureWord: '个' }),
  tea_set: furniture('茶具套组', 1, 1, 25, ['drink', 'cozy'], { placement: 'surface', measureWord: '套' }),
  speaker: furniture('蓝牙音箱', 1, 1, 25, ['hobby', 'noisy', 'appliance'], { placement: 'surface', measureWord: '台' }),
  alarm_clock: furniture('桌面闹钟', 1, 1, 20, ['cozy'], { placement: 'surface', measureWord: '个' }),
}
