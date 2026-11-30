import heatmapAttrs from '../heatmap/attributes';
import { extendFlat } from '../../lib/extend';

// The heatmap attributes, so a heatmap trace converts by changing its type only.
const attributes = extendFlat({}, heatmapAttrs);

export default attributes;
