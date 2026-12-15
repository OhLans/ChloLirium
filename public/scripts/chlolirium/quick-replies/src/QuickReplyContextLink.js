import { QuickReplySet } from './QuickReplySet.js';

export class QuickReplyContextLink {
    static from(props) {
        const name = typeof props.set === 'string' ? props.set : props.set?.name;
        return Object.assign(new this(), props, { set: QuickReplySet.get(name) });
    }


    /**@type {QuickReplySet}*/ set;
    /**@type {Boolean}*/ isChained = false;

    toJSON() {
        return {
            set: this.set?.name,
            isChained: this.isChained,
        };
    }
}
