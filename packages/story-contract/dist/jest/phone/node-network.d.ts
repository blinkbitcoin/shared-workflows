/**
 * From here on a module that asks for one of Node's network modules gets it with nothing in it
 * that connects: reading from it works, for a library that only loads it. Called as the app
 * starts, whose modules are all loaded anew: what was loaded before (Jest, the test and its
 * setup files, this package) keeps the real ones.
 */
export declare const shutNodeNetwork: () => void;
