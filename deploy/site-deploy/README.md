# site-deploy profile for Patchline

Copy `profiles/patchline.conf` and `smoke/patchline.tsv` into ASV-Labs/site-deploy (same paths) and merge.
First deploy (run on the box): `DRY_RUN=1 FIRST_DEPLOY=1 site-deploy.sh deploy patchline ASV-Labs/patchline <sha>`, then the same with `DRY_RUN=0`.
