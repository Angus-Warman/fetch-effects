var fx = (() => {
    const foo = () => {
        console.log("bar");
    };

    var api = {
        foo,
    };
    return api;
})();
