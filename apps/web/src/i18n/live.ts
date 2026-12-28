// Language-following access to the shared dictionary from non-component code (api client, lib/*).
// Components use `useT()` instead.
import { defineDict } from './lang';
import { tr, type Dict } from './tr';
import { en } from './en';

export const T: Dict = defineDict<Dict>(tr, en);
