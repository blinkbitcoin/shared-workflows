export declare const REQUIREMENT_CATEGORIES: readonly ['physical-device', 'backend', 'credentials', 'platform'];
export type RequirementCategory = (typeof REQUIREMENT_CATEGORIES)[number];
export type RequirementKind = `${RequirementCategory}:${string}`;
/** Something a scenario needs from the device, the backend or the build, and why. */
export type Requirement = {
    readonly kind: RequirementKind;
    readonly reason: string;
};
export declare const isRequirementKind: (value: unknown) => value is RequirementKind;
/** The kind as typed, or a failure naming where it came from. */
export declare const requirementKind: (value: unknown, where: string) => RequirementKind;
export declare const categoryOf: (kind: RequirementKind) => RequirementCategory;
export declare const nameOf: (kind: RequirementKind) => string;
/** The requirements with each kind once, the first reason kept, in order. */
export declare const uniqueRequirements: (requirements: readonly Requirement[]) => Requirement[];
